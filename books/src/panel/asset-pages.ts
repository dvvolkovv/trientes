import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { PrismaClient } from "@prisma/client";
import type { Actor } from "../audit.js";
import { monthIndex, scheduleRows } from "../core/asset-rules.js";
import {
  accumulatedOf, assetBookCheck, createAsset, disposeAsset, listAssets, previewMonth, readAsset, runDepreciation, scheduleOf, setAutoDepreciation,
} from "../core/fixed-assets.js";
import { Dec } from "../core/money.js";
import { fiatDecimals } from "../core/units.js";
import { formatAmount, formatDate, panelLocale, ymd } from "./format.js";
import { h, page, type PageCtx } from "./html.js";
import { t } from "./i18n.js";
import { makeWriter, messageOf, type Sess } from "./forms.js";

// Основные средства в панели (шаг 7, слайс KN). Писать может роль EDIT; формы несут токен,
// выведенный из сеанса.

export type AssetPageDeps = {
  db: PrismaClient;
  path: (sub?: string) => string;
  session: (req: FastifyRequest, reply: FastifyReply) => Promise<Sess | null>;
  send: (reply: FastifyReply, status: number, html: string) => unknown;
  ctxOf: (s: Sess) => PageCtx;
  actorOf: (s: Sess) => Actor;
  csrfOf: (s: Sess) => string;
};

const ID = /^[a-z0-9]{20,40}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const thisMonth = () => new Date().toISOString().slice(0, 7);

export function registerAssetPages(app: FastifyInstance, d: AssetPageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const csrfField = (s: Sess) => h`<input type="hidden" name="csrf" value="${csrfOf(s)}">`;
  const writer = makeWriter(session, csrfOf);

  app.get<{ Querystring: { e?: string; ok?: string; m?: string; n?: string; sum?: string; skip?: string } }>("/panel/assets", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const base = s.tenant.baseCurrency;
    if (!base) return send(reply, 200, page(ctxOf(s), t(L, "nav_assets"), h`<p class="muted">${t(L, "no_base")}</p>`, "assets"));
    const dp = fiatDecimals(base);
    const amt = (v: Dec) => `${formatAmount(v.toString(), L, dp)} ${base}`;
    const month = req.query.m && MONTH.test(req.query.m) && monthIndex(req.query.m) <= monthIndex(thisMonth()) ? req.query.m : thisMonth();
    const [rows, check] = await Promise.all([listAssets(db, s.tenantId), assetBookCheck(db, s.tenantId)]);
    const preview = previewMonth(rows, month, dp);
    const live = rows.filter((a) => a.status === "ACTIVE");
    const edit = s.role === "EDIT";
    const ran = req.query.n !== undefined
      ? h`<div class="msg ok">${t(L, "dep_done", { n: req.query.n, sum: req.query.sum ?? "0", m: req.query.m ?? "" })}${req.query.skip && req.query.skip !== "0" ? h` · ${t(L, "dep_skipped", { n: req.query.skip })}` : ""}</div>`
      : "";
    const creditAccounts = edit
      ? await db.account.findMany({ where: { tenantId: s.tenantId, postable: true, archivedAt: null, OR: [{ unit: null }, { unit: base }], NOT: { systemKey: { in: ["fixed_assets", "depreciation_acc"] } } }, orderBy: { code: "asc" } })
      : [];
    const defaultCredit = creditAccounts.find((a) => a.systemKey === "payables")?.code;
    const today = ymd(new Date());
    const warn = !check.costDiff.isZero() || !check.accDiff.isZero();
    const body = h`${messageOf(L, req.query)}${ran}<p class="muted">${t(L, "assets_intro")}</p>
<div class="grid">
<div class="tile"><div class="muted">${t(L, "assets_cost")}</div><div class="v">${amt(check.costRegister)}</div></div>
<div class="tile"><div class="muted">${t(L, "assets_accumulated")}</div><div class="v">${amt(check.accRegister)}</div></div>
<div class="tile"><div class="muted">${t(L, "assets_net")}</div><div class="v">${amt(check.costRegister.minus(check.accRegister))}</div></div>
</div>
${warn ? h`<div class="msg bad">${t(L, "assets_book_diff", { cost: amt(check.costBook), acc: amt(check.accBook) })}</div>` : ""}
${rows.length ? h`<div class="scroll"><table><thead><tr><th>${t(L, "col_no")}</th><th>${t(L, "col_name")}</th><th>${t(L, "asset_in_service")}</th><th class="n">${t(L, "assets_cost")}</th><th class="n">${t(L, "assets_accumulated")}</th><th class="n">${t(L, "assets_net")}</th></tr></thead><tbody>
${rows.map((a) => { const acc = accumulatedOf(a); return h`<tr><td class="n">${a.number}</td><td><a href="${path(`assets/${a.id}`)}">${a.name}</a>${a.status === "DISPOSED" ? h` <span class="muted">· ${t(L, "asset_disposed")}</span>` : ""}</td><td>${formatDate(ymd(a.inServiceOn), L)}</td><td class="n">${amt(a.cost)}</td><td class="n">${amt(acc)}</td><td class="n">${amt(a.cost.minus(acc))}</td></tr>`; })}
</tbody></table></div>` : h`<p class="muted">${t(L, "assets_none")}</p>`}
${live.length ? h`<h2>${t(L, "dep_title")}</h2>
<form class="f" method="get" action="${path("assets")}"><label>${t(L, "dep_month")}<input type="month" name="m" value="${month}" max="${thisMonth()}"></label><button type="submit" class="ghost">${t(L, "show")}</button></form>
${preview.length ? h`<div class="scroll"><table><tbody>${preview.map((x) => h`<tr><td class="n">${x.a.number}</td><td>${x.a.name}</td><td class="n">${amt(x.due)}</td></tr>`)}
<tr><td></td><td><b>${t(L, "totals")}</b></td><td class="n"><b>${amt(preview.reduce((acc, x) => acc.plus(x.due), new Dec(0)))}</b></td></tr></tbody></table></div>
${edit ? h`<form class="f" method="post" action="${path("depreciation")}">${csrfField(s)}<input type="hidden" name="month" value="${month}"><button type="submit">${t(L, "dep_btn", { m: month })}</button></form>` : ""}`
  : h`<p class="muted">${t(L, "dep_nothing", { m: month })}</p>`}` : ""}
${live.length ? h`<div class="card"><div><b>${t(L, "auto_dep_title")}</b></div><p class="muted">${t(L, s.tenant.autoDepreciation ? "auto_dep_on" : "auto_dep_off")} ${t(L, "auto_dep_note")}</p>
${edit ? h`<form class="f" method="post" action="${path("depreciation/auto")}">${csrfField(s)}<input type="hidden" name="on" value="${s.tenant.autoDepreciation ? "0" : "1"}"><button type="submit" class="ghost">${t(L, s.tenant.autoDepreciation ? "auto_dep_disable" : "auto_dep_enable")}</button></form>` : ""}</div>` : ""}
${edit ? h`<h2>${t(L, "asset_new")}</h2><p class="muted">${t(L, "asset_new_hint")}</p>
<form class="f" method="post" action="${path("assets")}">${csrfField(s)}
<label>${t(L, "col_name")}<input name="name" required maxlength="200"></label>
<label>${t(L, "asset_inventory_no")}<input name="inventory_no" maxlength="40" size="10"></label>
<label>${t(L, "asset_acquired")}<input type="date" name="acquired_on" required max="${today}"></label>
<label>${t(L, "asset_in_service")}<input type="date" name="in_service_on" max="${today}"></label>
<label>${t(L, "asset_cost_field", { cur: base })}<input name="cost" inputmode="decimal" required size="10"></label>
<label>${t(L, "asset_salvage", { cur: base })}<input name="salvage" inputmode="decimal" size="10"></label>
<label>${t(L, "asset_life")}<input name="life" inputmode="numeric" required size="5"></label>
<label>${t(L, "asset_credit")}<select name="credit"><option value="">${t(L, "asset_credit_none")}</option>${creditAccounts.map((a) => h`<option value="${a.code}"${a.code === defaultCredit ? " selected" : ""}>${a.code} · ${a.name}</option>`)}</select></label>
<details><summary>${t(L, "asset_migrate")}</summary><p class="muted">${t(L, "asset_migrate_hint")}</p>
<label>${t(L, "asset_prior", { cur: base })}<input name="prior" inputmode="decimal" size="10"></label>
<label>${t(L, "asset_booked")}<input type="date" name="booked_on" max="${today}"></label></details>
<button type="submit">${t(L, "asset_create")}</button></form>` : h`<p class="muted">${t(L, "assets_forbidden")}</p>`}`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_assets"), body, "assets"));
  });

  app.post("/panel/assets", async (req, reply) => {
    const back = path("assets");
    const w = await writer(req, reply, back); if (!w) return;
    const f = w.f;
    const r = await createAsset(db, w.s.tenant, actorOf(w.s), {
      name: f.get("name") ?? "", inventoryNo: f.get("inventory_no") ?? undefined,
      acquiredOn: f.get("acquired_on") ?? "", inServiceOn: f.get("in_service_on") ?? "",
      cost: f.get("cost") ?? "", salvage: f.get("salvage") ?? "", lifeMonths: f.get("life") ?? "",
      priorDepreciation: f.get("prior") ?? "", bookedOn: f.get("booked_on") ?? "",
      creditAccount: f.get("credit") || undefined, byName: w.s.userName,
    });
    return reply.redirect(r.ok ? path(`assets/${r.asset.id}?ok=1`) : `${back}?e=${r.code}`, 303);
  });

  app.post("/panel/depreciation/auto", async (req, reply) => {
    const back = path("assets");
    const w = await writer(req, reply, back); if (!w) return;
    await setAutoDepreciation(db, w.s.tenant, actorOf(w.s), w.f.get("on") === "1", w.s.userName);
    return reply.redirect(`${back}?ok=1`, 303);
  });

  app.post("/panel/depreciation", async (req, reply) => {
    const back = path("assets");
    const w = await writer(req, reply, back); if (!w) return;
    const r = await runDepreciation(db, w.s.tenant, actorOf(w.s), { month: w.f.get("month") ?? "", byName: w.s.userName });
    if (!r.ok) return reply.redirect(`${back}?e=${r.code}`, 303);
    const L = panelLocale(w.s.locale);
    const sum = `${formatAmount(r.total, L, fiatDecimals(w.s.tenant.baseCurrency ?? "EUR"))} ${w.s.tenant.baseCurrency ?? ""}`;
    const q = new URLSearchParams({ m: r.month, n: String(r.posted), sum, skip: String(r.skipped.length) });
    return reply.redirect(`${back}?${q}`, 303);
  });

  app.get<{ Params: { id: string }; Querystring: { e?: string; ok?: string } }>("/panel/assets/:id", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const a = ID.test(req.params.id) ? await readAsset(db, s.tenantId, req.params.id) : null;
    const base = s.tenant.baseCurrency;
    if (!a || !base) return send(reply, 404, page(ctxOf(s), t(L, "not_found"), h``, "assets"));
    const dp = fiatDecimals(base);
    const amt = (v: Dec) => `${formatAmount(v.toString(), L, dp)} ${base}`;
    const acc = accumulatedOf(a);
    const posted = new Map(a.depreciations.map((x) => [x.month, x]));
    const now = monthIndex(thisMonth());
    const endMonth = a.disposedOn ? ymd(a.disposedOn).slice(0, 7) : null;
    const rows = scheduleRows(scheduleOf(a), dp)
      .filter((r) => !endMonth || monthIndex(r.month) <= monthIndex(endMonth))
      .filter((r) => posted.has(r.month) || r.month === endMonth || (!endMonth && monthIndex(r.month) >= now - 1 && monthIndex(r.month) <= now + 11));
    const entry = (id: string | null) => id ? h` · <a href="${path(`entries/${id}`)}">${t(L, "z_entry")}</a>` : "";
    const edit = s.role === "EDIT" && a.status === "ACTIVE";
    const today = ymd(new Date());
    const body = h`${messageOf(L, req.query)}<div class="card"><dl class="z">
<dt>${t(L, "col_no")}</dt><dd>${a.number}${a.inventoryNo ? ` · ${a.inventoryNo}` : ""}</dd>
<dt>${t(L, "asset_acquired")}</dt><dd>${formatDate(ymd(a.acquiredOn), L)}${entry(a.acquisitionEntryId)}</dd>
<dt>${t(L, "asset_in_service")}</dt><dd>${formatDate(ymd(a.inServiceOn), L)}</dd>
<dt>${t(L, "assets_cost")}</dt><dd>${amt(a.cost)}</dd>
${a.salvage.isZero() ? "" : h`<dt>${t(L, "asset_salvage", { cur: base })}</dt><dd>${amt(a.salvage)}</dd>`}
<dt>${t(L, "asset_life")}</dt><dd>${a.lifeMonths} · ${t(L, "asset_method_linear")}</dd>
${a.priorDepreciation.isZero() ? "" : h`<dt>${t(L, "asset_prior", { cur: base })}</dt><dd>${amt(a.priorDepreciation)}</dd>`}
<dt>${t(L, "assets_accumulated")}</dt><dd>${amt(acc)}</dd>
<dt><b>${t(L, "assets_net")}</b></dt><dd><b>${amt(a.cost.minus(acc))}</b></dd>
${a.disposedOn ? h`<dt>${t(L, "asset_disposed")}</dt><dd>${formatDate(ymd(a.disposedOn), L)}${entry(a.disposalEntryId)}${a.disposalNote ? h`<div class="muted">${a.disposalNote}</div>` : ""}</dd>` : ""}
</dl></div>
<h2>${t(L, "asset_schedule")}</h2><p class="muted">${t(L, endMonth ? "asset_schedule_hint_disposed" : "asset_schedule_hint")}</p>
<div class="scroll"><table><thead><tr><th>${t(L, "dep_month")}</th><th class="n">${t(L, "col_amount")}</th><th class="n">${t(L, "assets_accumulated")}</th><th class="n">${t(L, "assets_net")}</th><th></th></tr></thead><tbody>
${rows.map((r) => {
  const p = posted.get(r.month);
  const atDisposal = r.month === endMonth && !p;
  const amount = p ? p.amount : atDisposal ? a.disposalDepreciation ?? new Dec(0) : r.amount;
  const mark = p ? h`<a href="${path(`entries/${p.entryId}`)}">${t(L, "dep_posted")}</a>`
    : atDisposal && a.disposalEntryId ? h`<a href="${path(`entries/${a.disposalEntryId}`)}">${t(L, "dep_at_disposal")}</a>` : "";
  return h`<tr><td>${r.month}</td><td class="n">${amt(amount)}</td><td class="n">${amt(r.accumulated)}</td><td class="n">${amt(r.net)}</td><td>${mark}</td></tr>`;
})}
</tbody></table></div>
${edit ? h`<h2>${t(L, "asset_dispose")}</h2><p class="muted">${t(L, "asset_dispose_hint")}</p>
<form class="f" method="post" action="${path(`assets/${a.id}/dispose`)}">${csrfField(s)}
<label>${t(L, "col_date")}<input type="date" name="date" required max="${today}" value="${today}"></label>
<label>${t(L, "close_note")}<input name="note" maxlength="500"></label>
<button type="submit">${t(L, "asset_dispose_btn")}</button></form>` : ""}
<p><a class="btn ghost" href="${path("assets")}">${t(L, "nav_assets")}</a></p>`;
    return send(reply, 200, page(ctxOf(s), a.name, body, "assets"));
  });

  app.post<{ Params: { id: string } }>("/panel/assets/:id/dispose", async (req, reply) => {
    if (!ID.test(req.params.id)) return reply.redirect(path("assets"), 303);
    const back = path(`assets/${req.params.id}`);
    const w = await writer(req, reply, back); if (!w) return;
    const r = await disposeAsset(db, w.s.tenant, actorOf(w.s), { id: req.params.id, date: w.f.get("date") ?? "", note: w.f.get("note") ?? undefined, byName: w.s.userName });
    return reply.redirect(r.ok ? `${back}?ok=1` : `${back}?e=${r.code}`, 303);
  });

}
