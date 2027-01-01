import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { audit, type Actor } from "../audit.js";
import { DIM_KINDS } from "../core/dimensions.js";
import { MANUAL_ROWS_DEFAULT, MANUAL_ROWS_MAX, manualEntryInput, manualReversible, rowsOf, type ManualAccount, type ManualRowIn } from "../core/manual.js";
import { postEntry, reverseEntry } from "../core/post.js";
import { dateParam, panelLocale, ymd, type PanelLocale } from "./format.js";
import { h, page, type Html, type PageCtx } from "./html.js";
import { t, type PanelKey } from "./i18n.js";
import { makeWriter, messageOf, type Sess } from "./forms.js";

// Ручные проводки и вводные остатки (слайс KV). До слайса панель учёт только читала:
// записать мог лишь Trientes. Запись идёт той же дверью `postEntry`, что у API, — ни
// одного своего правила денег; сторно — тем же `reverseEntry`.

export type EntryPageDeps = {
  db: PrismaClient;
  path: (sub?: string) => string;
  session: (req: FastifyRequest, reply: FastifyReply) => Promise<Sess | null>;
  send: (reply: FastifyReply, status: number, html: string) => unknown;
  ctxOf: (s: Sess) => PageCtx;
  actorOf: (s: Sess) => Actor;
  csrfOf: (s: Sess) => string;
};

const NONCE_RE = /^[A-Za-z0-9_-]{16,40}$/;

type FormState = { date: string; memo: string; dim: string; rows: ManualRowIn[]; nonce: string; error?: { code: string; row?: number; detail?: string } };

/** Форма сторно на странице проводки — только у ручной и только роли EDIT. */
export function reverseForm(L: PanelLocale, path: (sub?: string) => string, csrf: string, s: Sess, e: { id: string; actorKind: string; reversesId: string | null; docRef: unknown; reversedBy: { id: string } | null }): Html {
  if (s.role !== "EDIT" || e.reversedBy || !manualReversible(e)) return h``;
  return h`<details class="card"><summary>${t(L, "me_reverse")}</summary>
<form class="f" method="post" action="${path(`entries/${e.id}/reverse`)}"><input type="hidden" name="csrf" value="${csrf}">
<label>${t(L, "me_reverse_date")}<input type="date" name="date" value="${ymd(new Date())}" required></label>
<label>${t(L, "me_reverse_reason")}<input name="memo" maxlength="300" minlength="3" required></label>
<button class="danger" type="submit">${t(L, "me_reverse_do")}</button></form>
<p class="muted">${t(L, "me_reverse_note")}</p></details>`;
}

export function registerEntryPages(app: FastifyInstance, d: EntryPageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const writer = makeWriter(session, csrfOf);

  async function accountsOf(tenantId: string) {
    const [accs, money] = await Promise.all([
      db.account.findMany({ where: { tenantId }, orderBy: { code: "asc" } }),
      db.moneyAccount.findMany({ where: { tenantId }, select: { id: true, accountId: true } }),
    ]);
    const moneyBy = new Map(money.map((m) => [m.accountId, m.id]));
    const map = new Map<string, ManualAccount>(accs.map((a) => [a.code, {
      code: a.code, unit: a.unit, moneyAccountId: moneyBy.get(a.id) ?? null, postable: a.postable, archived: !!a.archivedAt,
    }]));
    return { list: accs, map, opening: accs.find((a) => a.systemKey === "opening") ?? null };
  }

  async function render(reply: FastifyReply, s: Sess, opening: boolean, st: FormState, status = 200) {
    const L = panelLocale(s.locale);
    const base = s.tenant.baseCurrency;
    const kind = opening ? "opening" : "manual";
    if (!base) return send(reply, 409, page(ctxOf(s), t(L, opening ? "me_opening_title" : "me_new_title"), h`<p>${t(L, "no_base")}</p>`, "journal"));
    if (s.role !== "EDIT") return send(reply, 403, page(ctxOf(s), t(L, opening ? "me_opening_title" : "me_new_title"), h`<p>${t(L, "me_forbidden")}</p>`, "journal"));
    const { list } = await accountsOf(s.tenantId);
    const dims = await db.dimension.findMany({ where: { tenantId: s.tenantId, archivedAt: null }, orderBy: [{ kind: "asc" }, { name: "asc" }] });
    const accounts = list.filter((a) => a.postable && !a.archivedAt && !(opening && a.systemKey === "opening"));
    const accOptions = (cur: string) => h`<option value="">—</option>${accounts.map((a) => h`<option value="${a.code}"${a.code === cur ? h` selected` : ""}>${a.code} ${a.name}${a.unit && a.unit !== base ? ` · ${a.unit}` : ""}</option>`)}`;
    const rows = st.rows.length ? st.rows : [];
    while (rows.length < MANUAL_ROWS_DEFAULT) rows.push({ account: "", side: rows.length % 2 ? "C" : "D", amount: "", value: "", memo: "" });
    const err = st.error
      ? h`<div class="msg bad">${errText(L, st.error.code, st.error.detail)}${st.error.row ? h` · ${t(L, "me_row", { n: st.error.row })}` : ""}</div>`
      : h``;
    const rowHtml = rows.map((r, i) => h`<fieldset class="card"><legend>${t(L, "me_row", { n: i + 1 })}</legend>
<label>${t(L, "col_account")}<select name="acc">${accOptions(r.account)}</select></label>
<div class="row"><label>${t(L, "me_side")}<select name="side"><option value="D"${r.side === "D" ? h` selected` : ""}>${t(L, "col_debit")}</option><option value="C"${r.side === "C" ? h` selected` : ""}>${t(L, "col_credit")}</option></select></label>
<label>${t(L, "col_amount")}<input name="amt" inputmode="decimal" maxlength="40" value="${r.amount}"></label>
<label>${t(L, "me_value", { cur: base })}<input name="val" inputmode="decimal" maxlength="40" value="${r.value}" placeholder="${t(L, "me_value_ph")}"></label></div>
<label>${t(L, "me_line_memo")}<input name="lmemo" maxlength="300" value="${r.memo}"></label></fieldset>`);
    const more = rows.length < MANUAL_ROWS_MAX
      ? h`<p><a class="btn ghost small" href="${path(`entries/new?${opening ? "opening=1&" : ""}rows=${Math.min(MANUAL_ROWS_MAX, rows.length + 6)}`)}">${t(L, "me_more_rows")}</a></p>` : h``;
    const body = h`${err}
<p class="muted">${t(L, opening ? "me_opening_intro" : "me_intro", { cur: base })}</p>
<p class="muted">${t(L, "me_value_hint", { cur: base })}</p>
<form class="f" method="post" action="${path("entries")}"><input type="hidden" name="csrf" value="${csrfOf(s)}"><input type="hidden" name="nonce" value="${st.nonce}"><input type="hidden" name="kind" value="${kind}">
<div class="row"><label>${t(L, "col_date")}<input type="date" name="date" value="${st.date}" required></label>
${dims.length ? h`<label>${t(L, "me_dim")}<select name="dim"><option value="">${t(L, "dim_filter_all")}</option>${DIM_KINDS.map((k) => {
  const of = dims.filter((x) => x.kind === k);
  return of.length ? h`<optgroup label="${t(L, `dim_kind_${k}` as PanelKey)}">${of.map((x) => h`<option value="${x.id}"${x.id === st.dim ? h` selected` : ""}>${x.name}</option>`)}</optgroup>` : "";
})}</select></label>` : ""}</div>
<label>${t(L, "col_memo")}<input name="memo" maxlength="500" value="${st.memo}"${opening ? "" : h` required`}></label>
${rowHtml}
${more}
<button type="submit">${t(L, opening ? "me_opening_post" : "me_post")}</button></form>`;
    return send(reply, status, page(ctxOf(s), t(L, opening ? "me_opening_title" : "me_new_title"), body, "journal"));
  }

  app.get<{ Querystring: { opening?: string; rows?: string } }>("/panel/entries/new", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const opening = req.query.opening === "1";
    const n = Math.min(MANUAL_ROWS_MAX, Math.max(MANUAL_ROWS_DEFAULT, Number(req.query.rows) || MANUAL_ROWS_DEFAULT));
    const rows: ManualRowIn[] = Array.from({ length: n }, (_, i) => ({ account: "", side: opening ? "D" : i % 2 ? "C" : "D", amount: "", value: "", memo: "" }));
    return render(reply, s, opening, { date: ymd(new Date()), memo: "", dim: "", rows, nonce: randomBytes(18).toString("base64url") });
  });

  app.post("/panel/entries", async (req, reply) => {
    const back = path("entries/new");
    const w = await writer(req, reply, back); if (!w) return;
    const { s, f } = w;
    const opening = f.get("kind") === "opening";
    const nonce = f.get("nonce") ?? "";
    const st: FormState = {
      date: dateParam(f.get("date"), ymd(new Date())), memo: (f.get("memo") ?? "").trim(), dim: f.get("dim") ?? "",
      rows: rowsOf(f), nonce: NONCE_RE.test(nonce) ? nonce : randomBytes(18).toString("base64url"),
    };
    if (!NONCE_RE.test(nonce)) return render(reply, s, opening, { ...st, error: { code: "csrf" } }, 400);
    const base = s.tenant.baseCurrency;
    if (!base) return render(reply, s, opening, { ...st, error: { code: "base_currency_required" } }, 409);
    if (!opening && st.memo.length < 3) return render(reply, s, opening, { ...st, error: { code: "memo_required" } }, 400);
    const { map, opening: openAcc } = await accountsOf(s.tenantId);
    if (opening && !openAcc) return render(reply, s, opening, { ...st, error: { code: "opening_account_missing" } }, 409);
    const body = manualEntryInput(st.rows, map, {
      date: st.date, memo: st.memo || t(panelLocale(s.locale), "me_opening_memo"), dimension: st.dim || null, baseCurrency: base,
      openingAccount: opening ? openAcc!.code : null, externalId: `panel:${nonce}`,
    });
    if ("code" in body) return render(reply, s, opening, { ...st, error: body }, 400);
    const r = await postEntry(db, s.tenant, actorOf(s), body);
    if (!r.ok) return render(reply, s, opening, { ...st, error: { code: r.code, row: r.line, detail: r.detail } }, r.status);
    if (r.created) {
      await audit(db, actorOf(s), opening ? "OPENING_BALANCES_POSTED" : "MANUAL_ENTRY_POSTED", s.tenantId, { name: s.userName, number: r.entry.number, lines: r.entry.lines.length });
    }
    return reply.redirect(path(`entries/${r.entry.id}?ok=1`), 303);
  });

  app.post<{ Params: { id: string } }>("/panel/entries/:id/reverse", async (req, reply) => {
    const back = path(`entries/${req.params.id}`);
    const w = await writer(req, reply, back); if (!w) return;
    const { s, f } = w;
    const e = await db.entry.findFirst({ where: { id: req.params.id, tenantId: s.tenantId }, select: { id: true, number: true, actorKind: true, reversesId: true, docRef: true } });
    if (!e) return reply.redirect(`${back}?e=not_found`, 303);
    if (!manualReversible(e)) return reply.redirect(`${back}?e=not_manual`, 303);
    const reason = (f.get("memo") ?? "").trim();
    if (reason.length < 3) return reply.redirect(`${back}?e=reason_required`, 303);
    const L = panelLocale(s.locale);
    const r = await reverseEntry(db, s.tenant, actorOf(s), e.id, {
      date: f.get("date") ?? undefined, memo: t(L, "me_reverse_memo", { n: e.number, reason }).slice(0, 500),
    });
    if (!r.ok) return reply.redirect(`${back}?e=${r.code}`, 303);
    await audit(db, actorOf(s), "MANUAL_ENTRY_REVERSED", s.tenantId, { name: s.userName, number: e.number, reason, storno: r.entry.number });
    return reply.redirect(path(`entries/${r.entry.id}?ok=1`), 303);
  });
}

function errText(L: PanelLocale, code: string, detail?: string): string {
  const key = `err_${code}` as PanelKey;
  const base = /^[a-z_]{2,40}$/.test(code) && t(L, key) !== key ? t(L, key, { c: detail ?? "" }) : t(L, "err_generic");
  return code === "unbalanced" && detail ? `${base} (${detail})` : base;
}

export { messageOf };
