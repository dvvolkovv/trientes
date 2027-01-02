import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { PrismaClient, StockDocKind } from "@prisma/client";
import type { Actor } from "../audit.js";
import { Dec } from "../core/money.js";
import {
  UOMS, createItem, createStockDoc, itemCard, listStockDocs, readStockDoc, reverseStockDoc, setStockMethod, stockMethodLocked,
  stockReport, updateItem, warehousesOf,
} from "../core/stock.js";
import { ISSUE_REASONS } from "../core/stock-rules.js";
import { fiatDecimals } from "../core/units.js";
import { formatAmount, formatDate, panelLocale, ymd, type PanelLocale } from "./format.js";
import { h, page, raw, type Html, type PageCtx } from "./html.js";
import { t, type PanelKey } from "./i18n.js";
import { makeWriter, messageOf, type Sess } from "./forms.js";

// Склад в панели (слайс LI). Смотреть может любой вошедший, писать — роль EDIT.

export type StockPageDeps = {
  db: PrismaClient;
  path: (sub?: string) => string;
  session: (req: FastifyRequest, reply: FastifyReply) => Promise<Sess | null>;
  send: (reply: FastifyReply, status: number, html: string) => unknown;
  ctxOf: (s: Sess) => PageCtx;
  actorOf: (s: Sess) => Actor;
  csrfOf: (s: Sess) => string;
};

const ID = /^[a-z0-9]{20,40}$/;
const ROWS = 8;
const KINDS = { receipt: "RECEIPT", issue: "ISSUE", transfer: "TRANSFER", count: "COUNT" } as const satisfies Record<string, StockDocKind>;
type Slug = keyof typeof KINDS;
const slugOf = (k: StockDocKind) => (Object.entries(KINDS).find(([, v]) => v === k)![0]) as Slug;
function trimQty(raw: string, L: PanelLocale): string {
  const d = new Dec(raw);
  const dp = Math.min(6, Math.max(0, d.decimalPlaces()));
  return formatAmount(d.toFixed(dp), L, dp);
}

/** Строка ошибки: код словами плюс номер строки и доступный остаток, если они есть. */
function errorOf(L: PanelLocale, q: { e?: string; line?: string; detail?: string }): Html {
  if (!q.e) return raw("");
  const line = q.line && /^\d{1,3}$/.test(q.line) ? h` ${t(L, "inv_line_n", { n: q.line })}` : "";
  const detail = q.detail && /^-?[\d.]{1,40}$/.test(q.detail) ? h` ${t(L, q.e === "stock_backdated" ? "stock_last_move" : "stock_available", { v: trimQty(q.detail, L) })}`
    : q.detail && /^\d{4}-\d{2}-\d{2}$/.test(q.detail) ? h` ${t(L, "stock_last_move", { v: formatDate(q.detail, L) })}` : "";
  const key = `err_${q.e}` as PanelKey;
  const text = /^[a-z_]{2,40}$/.test(q.e) && t(L, key) !== key ? t(L, key) : t(L, "err_generic");
  return h`<div class="msg bad">${text}${line}${detail}</div>`;
}

export function registerStockPages(app: FastifyInstance, d: StockPageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const csrfField = (s: Sess) => h`<input type="hidden" name="csrf" value="${csrfOf(s)}">`;
  const writer = makeWriter(session, csrfOf);

  // ── Остатки ─────────────────────────────────────────────────────────────
  app.get<{ Querystring: { e?: string; ok?: string; d?: string; line?: string; detail?: string } }>("/panel/stock", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const base = s.tenant.baseCurrency;
    if (!base) return send(reply, 200, page(ctxOf(s), t(L, "nav_stock"), h`<p class="muted">${t(L, "no_base")}</p>`, "stock"));
    const dp = fiatDecimals(base);
    const amt = (v: Dec) => `${formatAmount(v.toString(), L, dp)} ${base}`;
    const at = req.query.d && /^\d{4}-\d{2}-\d{2}$/.test(req.query.d) ? req.query.d : ymd(new Date());
    const [r, whs, docs, locked] = await Promise.all([stockReport(db, s.tenant, at), warehousesOf(db, s.tenantId), listStockDocs(db, s.tenantId, 20), stockMethodLocked(db, s.tenantId)]);
    const whName = new Map(whs.map((w) => [w.id, w.name]));
    const edit = s.role === "EDIT";
    const where = (id: string | null) => (id ? whName.get(id) ?? "?" : t(L, "stock_no_warehouse"));
    const body = h`${errorOf(L, req.query)}${req.query.ok ? messageOf(L, { ok: "1" }) : ""}<p class="muted">${t(L, "stock_intro")}</p>
${edit ? h`<p class="row">${(Object.keys(KINDS) as Slug[]).map((k) => h`<a class="btn${k === "receipt" ? "" : " ghost"}" href="${path(`stock/new?k=${k}`)}">${t(L, `stock_new_${k}` as PanelKey)}</a>`)} <a class="btn ghost" href="${path("stock/items")}">${t(L, "stock_items")}</a></p>` : h`<p><a class="btn ghost" href="${path("stock/items")}">${t(L, "stock_items")}</a></p>`}
<div class="grid">
<div class="tile"><div class="muted">${t(L, "stock_total_cost")}</div><div class="v">${amt(r.totalCost)}</div></div>
<div class="tile"><div class="muted">${t(L, "stock_book")}</div><div class="v">${amt(r.inventoryBook)}</div></div>
<div class="tile"><div class="muted">${t(L, "stock_method")}</div><div class="v">${t(L, r.method === "FIFO" ? "crypto_method_FIFO" : "crypto_method_AVERAGE")}</div></div>
</div>
${r.withoutItem.isZero() ? "" : h`<div class="msg bad">${t(L, "stock_without_item", { v: amt(r.withoutItem) })}</div>`}
${edit && !locked ? h`<form class="f" method="post" action="${path("stock/method")}">${csrfField(s)}<label>${t(L, "stock_method")}<select name="method"><option value="AVERAGE"${r.method === "AVERAGE" ? raw(" selected") : ""}>${t(L, "crypto_method_AVERAGE")}</option><option value="FIFO"${r.method === "FIFO" ? raw(" selected") : ""}>${t(L, "crypto_method_FIFO")}</option></select></label><button class="ghost" type="submit">${t(L, "save")}</button></form><p class="muted">${t(L, "stock_method_hint")}</p>`
  : h`<p class="muted">${t(L, locked ? "stock_method_locked" : "stock_method_hint")}</p>`}
<form class="f" method="get" action="${path("stock")}"><label>${t(L, "at_date")}<input type="date" name="d" value="${at}"></label><button class="ghost" type="submit">${t(L, "show")}</button></form>
${r.rows.length ? h`<div class="scroll"><table><thead><tr><th>${t(L, "col_name")}</th><th class="n">${t(L, "stock_qty")}</th><th>${t(L, "stock_where")}</th><th class="n">${t(L, "stock_avg")}</th><th class="n">${t(L, "stock_cost")}</th></tr></thead><tbody>
${r.rows.map((x) => h`<tr><td><a href="${path(`stock/items/${x.id}`)}">${x.name}</a>${x.archived ? h` <span class="muted">· ${t(L, "archived")}</span>` : ""}</td>
<td class="n">${trimQty(x.qty.toString(), L)} ${x.uom}</td>
<td>${x.byWarehouse.length ? x.byWarehouse.map((w, i) => h`${i ? h`<br>` : ""}${where(w.warehouse)}: <span class="mono">${trimQty(w.qty.toString(), L)}</span>`) : "—"}</td>
<td class="n">${x.average ? formatAmount(x.average.toString(), L, Math.max(dp, Math.min(4, x.average.decimalPlaces()))) : "—"}</td><td class="n">${amt(x.cost)}</td></tr>`)}
</tbody></table></div>` : h`<p class="muted">${t(L, "stock_empty")}</p>`}
${whs.length ? "" : h`<p class="muted">${t(L, "stock_no_warehouses")} <a href="${path("structure")}">${t(L, "nav_structure")}</a></p>`}
<h2>${t(L, "stock_docs")}</h2>
${docs.length ? h`<div class="scroll"><table><thead><tr><th>${t(L, "col_no")}</th><th>${t(L, "col_date")}</th><th>${t(L, "stock_kind")}</th><th>${t(L, "stock_where")}</th></tr></thead><tbody>
${docs.map((x) => h`<tr><td class="n"><a href="${path(`stock/docs/${x.id}`)}">${x.number}</a></td><td>${formatDate(ymd(x.date), L)}</td><td>${t(L, `stock_kind_${x.kind}` as PanelKey)}${x.reversedAt ? h` <span class="muted">· ${t(L, "stock_reversed")}</span>` : ""}</td>
<td>${where(x.warehouseId)}${x.kind === "TRANSFER" ? h` → ${where(x.toWarehouseId)}` : ""}</td></tr>`)}
</tbody></table></div>` : h`<p class="muted">${t(L, "stock_docs_none")}</p>`}`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_stock"), body, "stock"));
  });

  app.post("/panel/stock/method", async (req, reply) => {
    const back = path("stock");
    const w = await writer(req, reply, back); if (!w) return;
    const r = await setStockMethod(db, w.s.tenant, actorOf(w.s), w.f.get("method"), w.s.userName);
    return reply.redirect(r.ok ? `${back}?ok=1` : `${back}?e=${r.code}`, 303);
  });

  // ── Новый документ ──────────────────────────────────────────────────────
  app.get<{ Querystring: { k?: string; e?: string; line?: string; detail?: string } }>("/panel/stock/new", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const slug = (req.query.k && req.query.k in KINDS ? req.query.k : "receipt") as Slug;
    const kind = KINDS[slug];
    if (s.role !== "EDIT") return reply.redirect(path("stock?e=forbidden"), 303);
    const base = s.tenant.baseCurrency;
    if (!base) return reply.redirect(path("stock"), 303);
    const [items, whs, accs] = await Promise.all([
      db.item.findMany({ where: { tenantId: s.tenantId, archivedAt: null }, orderBy: { name: "asc" }, take: 500 }),
      warehousesOf(db, s.tenantId),
      kind === "RECEIPT" ? db.account.findMany({ where: { tenantId: s.tenantId, postable: true, archivedAt: null, OR: [{ unit: null }, { unit: base }], NOT: { systemKey: "inventory" } }, orderBy: { code: "asc" } }) : Promise.resolve([]),
    ]);
    const live = whs.filter((w) => !w.archivedAt);
    const today = ymd(new Date());
    if (!items.length) {
      return send(reply, 200, page(ctxOf(s), t(L, `stock_new_${slug}` as PanelKey), h`<p class="muted">${t(L, "stock_need_items")}</p><p><a class="btn" href="${path("stock/items")}">${t(L, "stock_items")}</a></p>`, "stock"));
    }
    const whSelect = (name: string, label: PanelKey) => live.length
      ? h`<label>${t(L, label)}<select name="${name}"><option value="">${t(L, "stock_no_warehouse")}</option>${live.map((w, i) => h`<option value="${w.id}"${i === (name === "to" && live.length > 1 ? 1 : 0) ? raw(" selected") : ""}>${w.name}</option>`)}</select></label>`
      : raw("");
    const itemSel = h`<select name="item" aria-label="${t(L, "col_name")}"><option value="">—</option>${items.map((i) => h`<option value="${i.id}">${i.name} · ${i.uom}</option>`)}</select>`;
    const rows: Html[] = [];
    for (let i = 0; i < ROWS; i++) {
      rows.push(kind === "COUNT"
        ? h`<tr><td>${itemSel}</td><td><input name="counted" inputmode="decimal" size="6" aria-label="${t(L, "stock_counted")}"></td><td><input name="price" inputmode="decimal" size="7" aria-label="${t(L, "stock_price")}"></td></tr>`
        : h`<tr><td>${itemSel}</td><td><input name="qty" inputmode="decimal" size="6" aria-label="${t(L, "stock_qty")}"></td>${kind === "RECEIPT" ? h`<td><input name="price" inputmode="decimal" size="7" aria-label="${t(L, "stock_price")}"></td>` : ""}</tr>`);
    }
    const heads = kind === "COUNT" ? [t(L, "col_name"), t(L, "stock_counted"), t(L, "stock_price_surplus")]
      : kind === "RECEIPT" ? [t(L, "col_name"), t(L, "stock_qty"), t(L, "stock_price", { cur: base })] : [t(L, "col_name"), t(L, "stock_qty")];
    const defAcc = accs.find((a) => a.systemKey === "payables")?.code;
    const body = h`${errorOf(L, req.query)}<p class="muted">${t(L, `stock_hint_${slug}` as PanelKey)}</p>
<form method="post" action="${path("stock/docs")}">${csrfField(s)}<input type="hidden" name="kind" value="${slug}">
<div class="f"><label>${t(L, "col_date")}<input type="date" name="date" value="${today}" max="${today}" required></label>
${whSelect("wh", kind === "RECEIPT" ? "stock_to_wh" : kind === "TRANSFER" ? "stock_from_wh" : "stock_wh")}
${kind === "TRANSFER" ? whSelect("to", "stock_to_wh") : ""}
${kind === "RECEIPT" ? h`<label>${t(L, "stock_counter_receipt")}<select name="account">${accs.map((a) => h`<option value="${a.code}"${a.code === defAcc ? raw(" selected") : ""}>${a.code} · ${a.name}</option>`)}</select></label>` : ""}
${kind === "ISSUE" ? h`<label>${t(L, "stock_reason")}<select name="reason">${ISSUE_REASONS.map((r) => h`<option value="${r}">${t(L, `stock_reason_${r}` as PanelKey)}</option>`)}</select></label>` : ""}
</div>
<div class="scroll"><table><thead><tr>${heads.map((x) => h`<th>${x}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div>
<label>${t(L, "inv_note")}<textarea name="note" maxlength="500" rows="2"></textarea></label>
<input type="hidden" name="nonce" value="${crypto.randomUUID()}">
<p class="row"><button type="submit">${t(L, `stock_post_${slug}` as PanelKey)}</button> <a class="btn ghost" href="${path("stock")}">${t(L, "cancel")}</a></p></form>`;
    return send(reply, 200, page(ctxOf(s), t(L, `stock_new_${slug}` as PanelKey), body, "stock"));
  });

  app.post("/panel/stock/docs", async (req, reply) => {
    const pre = new URLSearchParams(typeof req.body === "string" ? req.body : "");
    const slug = (pre.get("kind") && (pre.get("kind") as string) in KINDS ? pre.get("kind") : "receipt") as Slug;
    const back = path(`stock/new?k=${slug}`);
    const w = await writer(req, reply, back); if (!w) return;
    const f = w.f;
    const items = f.getAll("item"), qtys = f.getAll("qty"), prices = f.getAll("price"), counted = f.getAll("counted");
    const lines = items.map((item, i) => ({ item, qty: qtys[i], price: prices[i], counted: counted[i] }));
    const nonce = f.get("nonce") ?? "";
    const r = await createStockDoc(db, w.s.tenant, actorOf(w.s), {
      kind: KINDS[slug], date: f.get("date") ?? "", warehouse: f.get("wh") || null, toWarehouse: f.get("to") || null,
      account: f.get("account") || undefined, reason: f.get("reason") || undefined, note: f.get("note") ?? undefined, lines,
      externalId: /^[0-9a-f-]{36}$/.test(nonce) ? `panel:${nonce}` : undefined, byName: w.s.userName,
    });
    if (!r.ok) {
      const q = new URLSearchParams({ e: r.code, ...(r.line ? { line: String(r.line) } : {}), ...(r.detail ? { detail: r.detail } : {}) });
      return reply.redirect(`${back}&${q}`, 303);
    }
    return reply.redirect(path(`stock/docs/${r.doc.id}?ok=1`), 303);
  });

  // ── Документ ────────────────────────────────────────────────────────────
  app.get<{ Params: { id: string }; Querystring: { e?: string; ok?: string } }>("/panel/stock/docs/:id", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const doc = ID.test(req.params.id) ? await readStockDoc(db, s.tenantId, req.params.id) : null;
    const base = s.tenant.baseCurrency;
    if (!doc || !base) return send(reply, 404, page(ctxOf(s), t(L, "not_found"), h``, "stock"));
    const dp = fiatDecimals(base);
    const amt = (v: Dec) => `${formatAmount(v.toString(), L, dp)} ${base}`;
    const whs = await warehousesOf(db, s.tenantId);
    const where = (id: string | null) => (id ? whs.find((w) => w.id === id)?.name ?? "?" : t(L, "stock_no_warehouse"));
    const isCount = doc.kind === "COUNT";
    const title = `${t(L, `stock_kind_${doc.kind}` as PanelKey)} № ${doc.number}`;
    const body = h`${messageOf(L, req.query)}<div class="card"><dl class="z">
<dt>${t(L, "col_date")}</dt><dd>${formatDate(ymd(doc.date), L)}</dd>
<dt>${t(L, "stock_where")}</dt><dd>${where(doc.warehouseId)}${doc.kind === "TRANSFER" ? h` → ${where(doc.toWarehouseId)}` : ""}</dd>
${doc.reason ? h`<dt>${t(L, "stock_reason")}</dt><dd>${t(L, `stock_reason_${doc.reason}` as PanelKey)}</dd>` : ""}
${doc.account ? h`<dt>${t(L, doc.kind === "RECEIPT" ? "stock_counter_receipt" : "stock_counter_issue")}</dt><dd>${doc.account}</dd>` : ""}
${doc.byName ? h`<dt>${t(L, "col_who")}</dt><dd>${doc.byName}</dd>` : ""}
<dt>${t(L, "z_entry")}</dt><dd>${doc.entryId ? h`<a href="${path(`entries/${doc.entryId}`)}">${t(L, "z_entry")}</a>` : t(L, "stock_no_entry")}</dd>
${doc.reversedAt ? h`<dt>${t(L, "stock_reversed")}</dt><dd>${formatDate(ymd(doc.reversedAt), L)}${doc.reverseEntryId ? h` · <a href="${path(`entries/${doc.reverseEntryId}`)}">${t(L, "z_entry")}</a>` : ""}<div class="muted">${doc.reverseReason ?? ""}</div></dd>` : ""}
</dl>${doc.note ? h`<p class="muted">${doc.note}</p>` : ""}</div>
<div class="scroll"><table><thead><tr><th>${t(L, "col_name")}</th>${isCount ? h`<th class="n">${t(L, "stock_booked")}</th><th class="n">${t(L, "stock_counted")}</th>` : ""}<th class="n">${t(L, isCount ? "stock_diff" : "stock_qty")}</th><th class="n">${t(L, "stock_cost")}</th></tr></thead><tbody>
${doc.lines.map((l) => h`<tr><td><a href="${path(`stock/items/${l.itemId}`)}">${l.item.name}</a></td>${isCount ? h`<td class="n">${trimQty(l.booked?.toString() ?? "0", L)}</td><td class="n">${trimQty(l.counted?.toString() ?? "0", L)}</td>` : ""}
<td class="n">${trimQty(l.qty.toString(), L)} ${l.item.uom}</td><td class="n">${amt(l.cost)}</td></tr>`)}
</tbody></table></div>
${s.role === "EDIT" && !doc.reversedAt ? h`<h2>${t(L, "stock_reverse")}</h2><p class="muted">${t(L, "stock_reverse_hint")}</p>
<form class="f" method="post" action="${path(`stock/docs/${doc.id}/reverse`)}">${csrfField(s)}<label>${t(L, "close_reason")}<input name="reason" required minlength="3" maxlength="500"></label><button type="submit" class="danger">${t(L, "stock_reverse_btn")}</button></form>` : ""}
<p><a class="btn ghost" href="${path("stock")}">${t(L, "nav_stock")}</a></p>`;
    return send(reply, 200, page(ctxOf(s), title, body, "stock"));
  });

  app.post<{ Params: { id: string } }>("/panel/stock/docs/:id/reverse", async (req, reply) => {
    if (!ID.test(req.params.id)) return reply.redirect(path("stock"), 303);
    const back = path(`stock/docs/${req.params.id}`);
    const w = await writer(req, reply, back); if (!w) return;
    const r = await reverseStockDoc(db, w.s.tenant, actorOf(w.s), req.params.id, { reason: w.f.get("reason") ?? "", byName: w.s.userName });
    return reply.redirect(r.ok ? `${back}?ok=1` : `${back}?e=${r.code}`, 303);
  });

  // ── Позиции ─────────────────────────────────────────────────────────────
  app.get<{ Querystring: { e?: string; ok?: string } }>("/panel/stock/items", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const items = await db.item.findMany({ where: { tenantId: s.tenantId }, orderBy: [{ archivedAt: "asc" }, { name: "asc" }], take: 1000 });
    const body = h`${messageOf(L, req.query)}<p class="muted">${t(L, "stock_items_intro")}</p>
${items.length ? h`<div class="scroll"><table><thead><tr><th>${t(L, "col_name")}</th><th>${t(L, "stock_uom")}</th><th>GTIN</th><th>${t(L, "stock_tracked")}</th></tr></thead><tbody>
${items.map((i) => h`<tr><td><a href="${path(`stock/items/${i.id}`)}">${i.name}</a>${i.archivedAt ? h` <span class="muted">· ${t(L, "archived")}</span>` : ""}</td><td>${i.uom}</td><td class="mono">${i.gtin ?? ""}</td><td>${i.trackStock ? t(L, "yes") : "—"}</td></tr>`)}
</tbody></table></div>` : h`<p class="muted">${t(L, "stock_items_none")}</p>`}
${s.role === "EDIT" ? h`<h2>${t(L, "stock_item_new")}</h2><form class="f" method="post" action="${path("stock/items")}">${csrfField(s)}
<label>${t(L, "col_name")}<input name="name" required maxlength="200"></label>
<label>${t(L, "stock_uom")}<select name="uom">${UOMS.map((u) => h`<option value="${u}">${u}</option>`)}</select></label>
<label>GTIN<input name="gtin" inputmode="numeric" maxlength="20" size="14"></label>
<button type="submit">${t(L, "stock_item_create")}</button></form>` : ""}
<p><a class="btn ghost" href="${path("stock")}">${t(L, "nav_stock")}</a></p>`;
    return send(reply, 200, page(ctxOf(s), t(L, "stock_items"), body, "stock"));
  });

  app.post("/panel/stock/items", async (req, reply) => {
    const back = path("stock/items");
    const w = await writer(req, reply, back); if (!w) return;
    const r = await createItem(db, w.s.tenant, actorOf(w.s), { name: w.f.get("name") ?? "", uom: w.f.get("uom") ?? "", gtin: w.f.get("gtin") ?? undefined, byName: w.s.userName });
    return reply.redirect(r.ok ? `${back}?ok=1` : `${back}?e=${r.code}`, 303);
  });

  app.get<{ Params: { id: string }; Querystring: { e?: string; ok?: string } }>("/panel/stock/items/:id", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const item = ID.test(req.params.id) ? await db.item.findFirst({ where: { id: req.params.id, tenantId: s.tenantId } }) : null;
    const base = s.tenant.baseCurrency;
    if (!item || !base) return send(reply, 404, page(ctxOf(s), t(L, "not_found"), h``, "stock"));
    const dp = fiatDecimals(base);
    const [moves, whs] = await Promise.all([itemCard(db, s.tenantId, item.id), warehousesOf(db, s.tenantId)]);
    const where = (id: string | null) => (id ? whs.find((w) => w.id === id)?.name ?? "?" : t(L, "stock_no_warehouse"));
    let run = new Dec(0);
    const body = h`${messageOf(L, req.query)}<div class="card"><dl class="z"><dt>${t(L, "stock_uom")}</dt><dd>${item.uom}</dd>${item.gtin ? h`<dt>GTIN</dt><dd>${item.gtin}</dd>` : ""}
<dt>${t(L, "stock_tracked")}</dt><dd>${item.trackStock ? t(L, "yes") : "—"}</dd></dl></div>
<h2>${t(L, "stock_moves")}</h2>
${moves.length ? h`<div class="scroll"><table><thead><tr><th>${t(L, "col_date")}</th><th>${t(L, "col_memo")}</th><th>${t(L, "stock_where")}</th><th class="n">${t(L, "stock_in")}</th><th class="n">${t(L, "stock_out")}</th><th class="n">${t(L, "stock_balance_qty")}</th><th class="n">${t(L, "stock_cost")}</th></tr></thead><tbody>
${moves.map((m) => { run = run.plus(m.side === "D" ? m.qty : m.qty.neg()); return h`<tr><td>${formatDate(m.date, L)}</td><td><a href="${path(`entries/${m.entryId}`)}">${m.memo ?? `#${m.number}`}</a></td><td>${where(m.warehouse)}</td>
<td class="n">${m.side === "D" ? trimQty(m.qty.toString(), L) : ""}</td><td class="n">${m.side === "C" ? trimQty(m.qty.toString(), L) : ""}</td><td class="n">${trimQty(run.toString(), L)}</td><td class="n">${formatAmount((m.side === "D" ? m.base : m.base.neg()).toString(), L, dp)}</td></tr>`; })}
</tbody></table></div>` : h`<p class="muted">${t(L, "stock_moves_none")}</p>`}
${s.role === "EDIT" ? h`<h2>${t(L, "stock_item_edit")}</h2><form class="f" method="post" action="${path(`stock/items/${item.id}`)}">${csrfField(s)}
<label>${t(L, "col_name")}<input name="name" required maxlength="200" value="${item.name}"></label>
<label class="check"><span><input type="checkbox" name="track" value="1"${item.trackStock ? raw(" checked") : ""}> ${t(L, "stock_tracked")}</span></label>
<label class="check"><span><input type="checkbox" name="archived" value="1"${item.archivedAt ? raw(" checked") : ""}> ${t(L, "archived")}</span></label>
<button type="submit">${t(L, "save")}</button></form>` : ""}
<p><a class="btn ghost" href="${path("stock")}">${t(L, "nav_stock")}</a></p>`;
    return send(reply, 200, page(ctxOf(s), item.name, body, "stock"));
  });

  app.post<{ Params: { id: string } }>("/panel/stock/items/:id", async (req, reply) => {
    if (!ID.test(req.params.id)) return reply.redirect(path("stock/items"), 303);
    const back = path(`stock/items/${req.params.id}`);
    const w = await writer(req, reply, back); if (!w) return;
    const r = await updateItem(db, w.s.tenant, actorOf(w.s), req.params.id, {
      name: (w.f.get("name") ?? "").trim() || undefined, trackStock: w.f.get("track") === "1", archived: w.f.get("archived") === "1", byName: w.s.userName,
    });
    return reply.redirect(r.ok ? `${back}?ok=1` : `${back}?e=${r.code}`, 303);
  });
}

