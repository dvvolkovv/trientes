import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { BankLine, PrismaClient } from "@prisma/client";
import type { Actor } from "../audit.js";
import {
  autoMatch, createBankAccount, deleteStatement, ignoreLine, importStatement, lineCandidates, listBankAccounts, listStatements,
  matchLine, openInvoices, postLine, postableAccounts, readStatement, reconcile, undoLine,
} from "../core/bank.js";
import { sureMatch, type Candidate } from "../core/bank-rules.js";
import { Dec } from "../core/money.js";
import { fiatDecimals } from "../core/units.js";
import { formatAmount, formatDate, panelLocale, ymd, type PanelLocale } from "./format.js";
import { makeWriter, messageOf, parseMultipart, type Sess } from "./forms.js";
import { h, page, raw, type Html, type PageCtx } from "./html.js";
import { t, type PanelKey } from "./i18n.js";

// Банк в панели (шаг 5, слайс KJ): банковские счета, загрузка выписки (CAMT.053 или
// MT940), строки выписки с подсказками счетов и сверка остатка с книгой. Пишет роль EDIT.

export type BankPageDeps = {
  db: PrismaClient;
  path: (sub?: string) => string;
  session: (req: FastifyRequest, reply: FastifyReply) => Promise<Sess | null>;
  send: (reply: FastifyReply, status: number, html: string) => unknown;
  ctxOf: (s: Sess) => PageCtx;
  actorOf: (s: Sess) => Actor;
  csrfOf: (s: Sess) => string;
};

const ID = /^[a-z0-9]{20,40}$/;
const SHOWN_CANDIDATES = 3;

export function registerBankPages(app: FastifyInstance, d: BankPageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const writer = makeWriter(session, csrfOf);
  const csrfField = (s: Sess) => h`<input type="hidden" name="csrf" value="${csrfOf(s)}">`;
  const amt = (v: Dec | string | null | undefined, L: PanelLocale, unit: string) =>
    v == null ? "" : `${formatAmount(v.toString(), L, fiatDecimals(unit))} ${unit}`;
  const signed = (v: Dec, L: PanelLocale, unit: string) => h`<span class="${v.lt(0) ? "bad" : "ok"}">${v.gt(0) ? "+" : ""}${amt(v, L, unit)}</span>`;

  // ── Банковские счета и выписки ───────────────────────────────────────────
  app.get<{ Querystring: { e?: string; ok?: string; d?: string } }>("/panel/bank", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const edit = s.role === "EDIT";
    const accounts = await listBankAccounts(db, s.tenantId);
    const statements = await listStatements(db, s.tenantId, undefined, 50);
    const dup = req.query.d && /^\d{1,5}$/.test(req.query.d) ? h`<p class="muted">${t(L, "bank_duplicates", { n: req.query.d })}</p>` : raw("");
    const tiles = accounts.length
      ? h`<div class="grid">${accounts.map((a) => h`<div class="tile"><div><b>${a.name}</b>${a.bank ? h` <span class="muted">· ${a.bank}</span>` : ""}</div>
${a.iban ? h`<div class="muted num">${a.iban}</div>` : ""}<div class="muted">${t(L, "bank_book_balance")}</div><div class="v">${amt(a.balance, L, a.unit)}</div>
<div class="muted">${a.open ? h`<span class="bad">${t(L, "bank_open_lines", { n: a.open })}</span>` : t(L, "bank_all_done")}</div></div>`)}</div>`
      : h`<p class="muted">${t(L, "bank_none")}</p>`;
    const upload = edit && accounts.length
      ? h`<h2>${t(L, "bank_upload")}</h2><form class="f" method="post" enctype="multipart/form-data" action="${path("bank/upload")}">${csrfField(s)}
<label>${t(L, "bank_account")}<select name="money">${accounts.map((a) => h`<option value="${a.id}">${a.name} · ${a.unit}</option>`)}</select></label>
<label>${t(L, "bank_file")}<input type="file" name="file" required accept=".xml,.sta,.mt940,.txt,.940,.camt,.053"></label>
<button type="submit">${t(L, "bank_upload_btn")}</button></form><p class="muted">${t(L, "bank_upload_hint")}</p>`
      : raw("");
    const newAcc = edit
      ? h`<details${accounts.length ? "" : raw(" open")}><summary>${t(L, "bank_new")}</summary><form class="f" method="post" action="${path("bank/accounts")}">${csrfField(s)}
<label>${t(L, "bank_new_name")}<input name="name" required maxlength="120"></label>
<label>IBAN<input name="iban" maxlength="40" size="26"></label>
<label>${t(L, "bank_new_bank")}<input name="bank" maxlength="120"></label>
<label>${t(L, "desk_unit")}<input name="unit" value="${s.tenant.baseCurrency ?? "EUR"}" maxlength="3" size="4"></label>
<button type="submit">${t(L, "bank_new_btn")}</button></form></details>`
      : h`<p class="muted">${t(L, "bank_forbidden")}</p>`;
    const list = statements.length
      ? h`<h2>${t(L, "bank_statements")}</h2><div class="scroll"><table><thead><tr><th>${t(L, "bank_account")}</th><th>${t(L, "bank_period")}</th><th class="n">${t(L, "bank_lines")}</th><th class="n">${t(L, "bank_closing")}</th><th>${t(L, "inv_state")}</th></tr></thead><tbody>
${statements.map(({ row, open }) => h`<tr><td><a href="${path(`bank/${row.id}`)}">${row.moneyAccount.name}</a><div class="muted">${row.format === "CAMT053" ? "CAMT.053" : "MT940"}${row.ref ? ` · ${row.ref}` : ""}</div></td>
<td>${row.fromDate ? formatDate(ymd(row.fromDate), L) : ""} — ${row.toDate ? formatDate(ymd(row.toDate), L) : ""}</td><td class="n">${row.lineCount}</td><td class="n">${amt(row.closingBalance, L, row.unit)}</td>
<td>${open ? h`<span class="bad">${t(L, "bank_open_lines", { n: open })}</span>` : h`<span class="ok">${t(L, "bank_all_done")}</span>`}</td></tr>`)}
</tbody></table></div>`
      : raw("");
    const body = h`${messageOf(L, req.query)}${dup}<p class="muted">${t(L, "bank_intro")}</p>${tiles}${upload}${list}${newAcc}`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_bank"), body, "bank"));
  });

  app.post("/panel/bank/accounts", async (req, reply) => {
    const back = path("bank");
    const w = await writer(req, reply, back); if (!w) return;
    const r = await createBankAccount(db, w.s.tenant, actorOf(w.s), {
      name: w.f.get("name") ?? "", iban: w.f.get("iban") ?? undefined, bankName: w.f.get("bank") ?? undefined, unit: w.f.get("unit") || undefined, byName: w.s.userName,
    });
    return reply.redirect(`${back}?${r.ok ? "ok=1" : `e=${r.code}`}`, 303);
  });

  app.post("/panel/bank/upload", async (req, reply) => {
    const back = path("bank");
    const s = await session(req, reply); if (!s) return;
    const mp = parseMultipart(req.body, req.headers["content-type"]);
    if (!mp) return reply.redirect(`${back}?e=statement_file_empty`, 303);
    if (mp.fields.get("csrf") !== csrfOf(s)) return reply.redirect(`${back}?e=csrf`, 303);
    if (s.role !== "EDIT") return reply.redirect(`${back}?e=forbidden`, 303);
    const file = mp.files.get("file");
    if (!file || !file.data.length) return reply.redirect(`${back}?e=statement_file_empty`, 303);
    const r = await importStatement(db, s.tenant, actorOf(s), { moneyAccount: mp.fields.get("money") ?? "", file: new Uint8Array(file.data), byName: s.userName });
    if (!r.ok) {
      if (r.code === "already_imported" && r.detail && ID.test(r.detail)) return reply.redirect(path(`bank/${r.detail}?e=already_imported`), 303);
      return reply.redirect(`${back}?e=${r.code}`, 303);
    }
    return reply.redirect(path(`bank/${r.statement.id}?ok=1${r.duplicates ? `&d=${r.duplicates}` : ""}`), 303);
  });

  // ── Выписка ──────────────────────────────────────────────────────────────
  app.get<{ Params: { id: string }; Querystring: { e?: string; ok?: string; d?: string; f?: string } }>("/panel/bank/:id", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const st = ID.test(req.params.id) ? await readStatement(db, s.tenantId, req.params.id) : null;
    if (!st) return send(reply, 404, page(ctxOf(s), t(L, "not_found"), h``, "bank"));
    const edit = s.role === "EDIT";
    const unit = st.unit;
    const rec = await reconcile(db, st);
    const onlyOpen = req.query.f !== "all";
    const shown = onlyOpen ? st.lines.filter((l) => l.status === "OPEN") : st.lines;
    const open = await openInvoices(db, s.tenantId, unit);
    const cands = new Map<string, Candidate[]>(st.lines.filter((l) => l.status === "OPEN").map((l) => [l.id, lineCandidates(l, open)]));
    const sureCount = [...cands.values()].filter((c) => sureMatch(c)).length;
    const accs = edit ? await postableAccounts(db, s.tenantId) : [];
    const cps = edit ? await db.counterparty.findMany({ where: { tenantId: s.tenantId, archivedAt: null }, orderBy: { name: "asc" }, take: 500 }) : [];
    const invNames = new Map((await db.invoice.findMany({ where: { id: { in: st.lines.flatMap((l) => (l.invoiceId ? [l.invoiceId] : [])) } }, select: { id: true, kind: true, number: true, counterparty: { select: { name: true } } } })).map((i) => [i.id, i]));

    const recTile = (label: string, v: Dec | null, bad = false) => h`<div class="tile"><div class="muted">${label}</div><div class="v${bad ? " bad" : ""}">${v == null ? "—" : amt(v, L, unit)}</div></div>`;
    const recBlock = h`<div class="grid">
${recTile(t(L, "bank_rec_statement", { d: rec.at ? formatDate(rec.at, L) : "—" }), st.closingBalance)}
${recTile(t(L, "bank_rec_book"), rec.book)}
${recTile(t(L, "bank_rec_diff"), rec.diff, !!rec.diff && !rec.diff.isZero())}
${recTile(t(L, "bank_rec_open", { n: rec.openCount }), rec.openSum)}
</div>
${rec.diff == null ? h`<p class="muted">${t(L, "bank_rec_no_closing")}</p>`
  : rec.diff.isZero() ? h`<div class="msg ok">${t(L, "bank_rec_ok")}</div>`
  : rec.explained && rec.explained.isZero() ? h`<div class="msg">${t(L, "bank_rec_after_open")}</div>`
  : h`<div class="msg bad">${t(L, "bank_rec_unexplained", { v: amt(rec.explained ?? rec.diff, L, unit) })}</div>`}
${rec.gap && !rec.gap.isZero() ? h`<div class="msg bad">${t(L, "bank_rec_gap", { v: amt(rec.gap, L, unit) })}</div>` : ""}`;

    const lineInfo = (l: BankLine) => h`<div><b>${l.counterName ?? t(L, "bank_no_name")}</b>${l.counterIban ? h` <span class="muted num">${l.counterIban}</span>` : ""}</div>
${l.remittance ? h`<div class="muted">${l.remittance}</div>` : ""}${l.endToEnd ? h`<div class="muted">${t(L, "bank_e2e")}: ${l.endToEnd}</div>` : ""}`;
    const back = (l: BankLine) => path(`bank/${st.id}${onlyOpen ? "" : "?f=all"}#l${l.n}`);
    const statusOf = (l: BankLine): Html => {
      if (l.status === "MATCHED") {
        const i = l.invoiceId ? invNames.get(l.invoiceId) : null;
        return h`<span class="ok">${t(L, "bank_st_MATCHED")}</span>${i ? h` <a href="${path(`invoices/${i.id}`)}">${t(L, i.kind === "SALE" ? "inv_title_SALE" : "inv_title_PURCHASE")} № ${i.number ?? ""} · ${i.counterparty.name}</a>` : ""}`;
      }
      if (l.status === "POSTED") return h`<span class="ok">${t(L, "bank_st_POSTED", { a: l.account ?? "" })}</span>${l.entryId ? h` <a href="${path(`entries/${l.entryId}`)}">${t(L, "z_entry")}</a>` : ""}`;
      if (l.status === "IGNORED") return h`<span class="muted">${t(L, "bank_st_IGNORED")}: ${l.ignoreReason ?? ""}</span>`;
      return h`<span class="bad">${t(L, "bank_st_OPEN")}</span>`;
    };
    const actionsOf = (l: BankLine): Html => {
      if (!edit) return raw("");
      const act = (sub: string) => path(`bank/lines/${l.id}/${sub}?b=${encodeURIComponent(back(l))}`);
      if (l.status !== "OPEN") return h`<form class="inline" method="post" action="${act("undo")}">${csrfField(s)}<button class="ghost small" type="submit">${t(L, "bank_undo")}</button></form>${l.decidedBy ? h` <span class="muted">${l.decidedBy}</span>` : ""}`;
      const list = (cands.get(l.id) ?? []).slice(0, SHOWN_CANDIDATES);
      const sure = sureMatch(cands.get(l.id) ?? []);
      const matchForms = list.map((c) => h`<form class="inline" method="post" action="${act("match")}">${csrfField(s)}<input type="hidden" name="invoice" value="${c.invoice.id}">
<button class="${c === sure ? "" : "ghost "}small" type="submit">${t(L, "bank_pay_invoice", { n: c.invoice.number ?? "", cp: c.invoice.counterpartyName, due: amt(c.invoice.due, L, unit) })}</button></form>
<span class="muted">${c.reasons.map((r) => t(L, `bank_why_${r}` as PanelKey)).join(" · ")}</span>`);
      return h`${list.length ? h`<div class="row">${matchForms}</div>` : h`<div class="muted">${t(L, l.amount.gt(0) ? "bank_no_cand_in" : "bank_no_cand_out")}</div>`}
<details><summary>${t(L, "bank_post_open")}</summary><form class="f" method="post" action="${act("post")}">${csrfField(s)}
<label>${t(L, "bank_post_account")}<select name="account">${accs.map((a) => h`<option value="${a.code}"${a.systemKey === (l.amount.gt(0) ? "other_income" : "other_exp") ? raw(" selected") : ""}>${a.code} · ${a.name}</option>`)}</select></label>
<label>${t(L, "inv_counterparty")}<select name="cp"><option value="">—</option>${cps.map((c) => h`<option value="${c.id}">${c.name}</option>`)}</select></label>
<label>${t(L, "bank_post_memo")}<input name="memo" maxlength="300"></label>
<button type="submit">${t(L, "bank_post_btn")}</button></form><p class="muted">${t(L, "bank_post_hint")}</p></details>
<details><summary>${t(L, "bank_ignore_open")}</summary><form class="f" method="post" action="${act("ignore")}">${csrfField(s)}
<label>${t(L, "bank_ignore_reason")}<input name="reason" minlength="3" maxlength="300" required></label><button class="ghost" type="submit">${t(L, "bank_ignore_btn")}</button></form>
<p class="muted">${t(L, "bank_ignore_hint")}</p></details>`;
    };
    const rows = shown.map((l) => h`<tr id="l${l.n}"><td>${formatDate(ymd(l.bookingDate), L)}</td><td>${lineInfo(l)}</td><td class="n">${signed(l.amount, L, unit)}</td><td>${statusOf(l)}${actionsOf(l)}</td></tr>`);
    const decided = st.lines.some((l) => l.status === "MATCHED" || l.status === "POSTED");
    const top = edit
      ? h`<p class="row">${sureCount ? h`<form class="inline" method="post" action="${path(`bank/${st.id}/auto`)}">${csrfField(s)}<button type="submit">${t(L, "bank_auto", { n: sureCount })}</button></form>` : ""}
${!decided ? h`<form class="inline" method="post" action="${path(`bank/${st.id}/delete`)}">${csrfField(s)}<button class="ghost" type="submit">${t(L, "bank_delete")}</button></form>` : ""}</p>
${sureCount ? h`<p class="muted">${t(L, "bank_auto_hint")}</p>` : ""}`
      : raw("");
    const dup = req.query.d && /^\d{1,5}$/.test(req.query.d) ? h`<p class="muted">${t(L, "bank_duplicates", { n: req.query.d })}</p>` : raw("");
    const filter = h`<p class="row"><a class="btn ${onlyOpen ? "" : "ghost"}" href="${path(`bank/${st.id}`)}">${t(L, "bank_f_open", { n: rec.openCount })}</a> <a class="btn ${onlyOpen ? "ghost" : ""}" href="${path(`bank/${st.id}?f=all`)}">${t(L, "bank_f_all", { n: st.lines.length })}</a></p>`;
    const body = h`${messageOf(L, req.query)}${dup}
<div class="card"><dl class="z"><dt>${t(L, "bank_account")}</dt><dd>${st.moneyAccount.name}${st.iban ? h` <span class="muted num">${st.iban}</span>` : ""}</dd>
<dt>${t(L, "bank_period")}</dt><dd>${st.fromDate ? formatDate(ymd(st.fromDate), L) : ""} — ${st.toDate ? formatDate(ymd(st.toDate), L) : ""}</dd>
<dt>${t(L, "bank_opening")}</dt><dd>${amt(st.openingBalance, L, unit) || "—"}</dd>
<dt>${t(L, "bank_format")}</dt><dd>${st.format === "CAMT053" ? "CAMT.053" : "MT940"}${st.ref ? ` · ${st.ref}` : ""} · ${st.importedBy}</dd></dl></div>
${recBlock}${top}${filter}
${rows.length ? h`<div class="scroll"><table><thead><tr><th>${t(L, "inv_date")}</th><th>${t(L, "bank_who_what")}</th><th class="n">${t(L, "bank_amount")}</th><th>${t(L, "inv_state")}</th></tr></thead><tbody>${rows}</tbody></table></div>`
  : h`<p class="muted">${t(L, onlyOpen ? "bank_none_open" : "bank_none_lines")}</p>`}
<p><a class="btn ghost" href="${path("bank")}">${t(L, "nav_bank")}</a></p>`;
    return send(reply, 200, page(ctxOf(s), t(L, "bank_statement_title", { name: st.moneyAccount.name }), body, "bank"));
  });

  app.post<{ Params: { id: string } }>("/panel/bank/:id/auto", async (req, reply) => {
    if (!ID.test(req.params.id)) return reply.redirect(path("bank"), 303);
    const back = path(`bank/${req.params.id}`);
    const w = await writer(req, reply, back); if (!w) return;
    const r = await autoMatch(db, w.s.tenant, actorOf(w.s), req.params.id, w.s.userName);
    return reply.redirect(r.ok ? `${back}?ok=1` : `${back}?e=${r.code}`, 303);
  });

  app.post<{ Params: { id: string } }>("/panel/bank/:id/delete", async (req, reply) => {
    if (!ID.test(req.params.id)) return reply.redirect(path("bank"), 303);
    const back = path(`bank/${req.params.id}`);
    const w = await writer(req, reply, back); if (!w) return;
    const r = await deleteStatement(db, w.s.tenant, actorOf(w.s), req.params.id, w.s.userName);
    return reply.redirect(r.ok ? path("bank?ok=1") : `${back}?e=${r.code}`, 303);
  });

  /** Возврат после действия со строкой — на ту же строку той же выписки, и только к себе. */
  const backOf = (raw: unknown) => {
    const v = typeof raw === "string" ? raw : "";
    return v.startsWith(path("bank/")) && !v.includes("//", 1) && /^[A-Za-z0-9/_?=&#.-]+$/.test(v) ? v : path("bank");
  };
  const withMsg = (back: string, q: string) => {
    const [base, hash] = back.split("#");
    return `${base}${base.includes("?") ? "&" : "?"}${q}${hash ? `#${hash}` : ""}`;
  };
  const lineAct = (run: (w: { s: Sess; f: URLSearchParams }, id: string) => Promise<{ ok: boolean; code?: string }>) =>
    async (req: FastifyRequest<{ Params: { lid: string }; Querystring: { b?: string } }>, reply: FastifyReply) => {
      const back = backOf(req.query.b);
      if (!ID.test(req.params.lid)) return reply.redirect(back, 303);
      const w = await writer(req, reply, back.split("#")[0]); if (!w) return;
      const r = await run(w, req.params.lid);
      return reply.redirect(withMsg(back, r.ok ? "ok=1" : `e=${(r as { code: string }).code}`), 303);
    };

  app.post("/panel/bank/lines/:lid/match", lineAct((w, id) => matchLine(db, w.s.tenant, actorOf(w.s), id, w.f.get("invoice") ?? "", w.s.userName)));
  app.post("/panel/bank/lines/:lid/post", lineAct((w, id) => postLine(db, w.s.tenant, actorOf(w.s), id, {
    account: w.f.get("account") ?? "", counterparty: w.f.get("cp") || undefined, memo: w.f.get("memo") ?? undefined, byName: w.s.userName,
  })));
  app.post("/panel/bank/lines/:lid/ignore", lineAct((w, id) => ignoreLine(db, w.s.tenant, actorOf(w.s), id, { reason: w.f.get("reason") ?? "", byName: w.s.userName })));
  app.post("/panel/bank/lines/:lid/undo", lineAct((w, id) => undoLine(db, w.s.tenant, actorOf(w.s), id, w.s.userName)));
}
