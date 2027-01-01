import type { FastifyInstance } from "fastify";
import type { Dec } from "../core/money.js";
import { fiatDecimals } from "../core/units.js";
import { readTaxCodeBook } from "../country/tax-code-book.js";
import { codeName } from "../country/tax-codes.js";
import { readVatReport, vatFiling } from "../core/vat.js";
import { parseVatPeriod, periodOf, prevPeriod, recentPeriods, type VatPeriod, type VatPeriodKind, type VatRateRow } from "../core/vat-rules.js";
import { formatAmount, panelLocale, ymd } from "./format.js";
import { snapshotNote } from "./snapshot-note.js";
import { h, page } from "./html.js";
import { t, type PanelKey } from "./i18n.js";
import type { PeriodPageDeps } from "./period-pages.js";

// Сводка НДС за период в панели (слайс KS). Читать может любой вошедший; это справка к
// декларации, а не декларация: форму страны заполняет человек или консультант.

const KINDS: readonly VatPeriodKind[] = ["month", "quarter", "year"];

export function registerVatPages(app: FastifyInstance, d: PeriodPageDeps) {
  const { db, path, session, send, ctxOf } = d;

  app.get<{ Querystring: { p?: string; k?: string } }>("/panel/reports/vat", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const base = s.tenant.baseCurrency;
    if (!base) return send(reply, 200, page(ctxOf(s), t(L, "nav_vat"), h`<p class="muted">${t(L, "no_base")}</p>`, "vat"));
    const dp = fiatDecimals(base);
    const amt = (v: Dec) => formatAmount(v.toString(), L, dp);
    const today = ymd(new Date());
    const filing = await vatFiling(db, s.tenant, L);
    const kind: VatPeriodKind = KINDS.includes(req.query.k as VatPeriodKind) ? (req.query.k as VatPeriodKind) : filing.kind;
    // По умолчанию — последний завершившийся период: его и декларируют.
    const asked = parseVatPeriod(req.query.p);
    const period: VatPeriod = asked ?? prevPeriod(periodOf(kind, today));
    const [r, codeBook] = await Promise.all([readVatReport(db, s.tenant, period, L), readTaxCodeBook(db, s.tenant)]);
    const codeList = r.snapshot?.taxCodes ?? codeBook.codes;
    const nameOf = (code: string) => { const c = codeList.find((x) => x.code === code); return c ? codeName(c, L) : ""; };
    const snapHtml = await snapshotNote(db, s.tenant, r.snapshot, L);
    const label = (p: VatPeriod) => p.kind === "month" ? p.key : p.kind === "quarter" ? p.key.replace("-Q", " · Q") : p.key;
    const options = recentPeriods(period.kind, today, 12);
    if (!options.some((o) => o.key === period.key)) options.push(period);
    const rateName = (x: VatRateRow) => (x.rate === null ? t(L, "vat_rate_unknown") : `${Number(x.rate).toLocaleString(L === "ru" ? "ru-RU" : "en-US")} %`);
    const table = (rows: VatRateRow[], total: Dec, totalKey: PanelKey) => rows.length
      ? h`<div class="scroll"><table><thead><tr><th>${t(L, "vat_col_rate")}</th><th class="n">${t(L, "vat_col_base")}</th><th class="n">${t(L, "vat_col_tax")}</th></tr></thead><tbody>
${rows.map((x) => h`<tr><td>${rateName(x)}</td><td class="n">${x.base ? amt(x.base) : "—"}</td><td class="n">${amt(x.tax)}</td></tr>`)}
<tr class="total"><td>${t(L, totalKey)}</td><td></td><td class="n">${amt(total)}</td></tr></tbody></table></div>`
      : h`<p class="muted">${t(L, "vat_rows_none")}</p>`;
    const unknown = [...r.summary.output, ...r.summary.input].some((x) => x.rate === null);
    const pay = r.summary.payable;
    const body = h`<form class="f" method="get" action="${path("reports/vat")}">
<label>${t(L, "vat_kind")}<select name="k">${KINDS.map((k) => h`<option value="${k}"${k === period.kind ? " selected" : ""}>${t(L, `vat_kind_${k}` as PanelKey)}</option>`)}</select></label>
<button type="submit" class="ghost">${t(L, "show")}</button></form>
<form class="f" method="get" action="${path("reports/vat")}"><input type="hidden" name="k" value="${period.kind}">
<label>${t(L, "vat_period")}<select name="p">${options.map((o) => h`<option value="${o.key}"${o.key === period.key ? " selected" : ""}>${label(o)} (${o.from} — ${o.to})</option>`)}</select></label>
<button type="submit">${t(L, "show")}</button></form>
<p class="muted">${t(L, "vat_intro", { cur: base })}</p>
${snapHtml}
<p class="muted">${t(L, "vat_filing", { kind: t(L, `vat_kind_${filing.kind}` as PanelKey) })}${filing.due ? h` · ${t(L, "vat_due", { due: filing.due })}` : ""} · <a href="${path("country")}">${t(L, "nav_country")}</a></p>
${r.noAccounts ? h`<p class="msg bad">${t(L, "vat_no_accounts")}</p>` : ""}
<div class="grid">
<div class="tile"><div class="muted">${t(L, "vat_output_total")}</div><div class="v">${amt(r.summary.outputTax)}</div></div>
<div class="tile"><div class="muted">${t(L, "vat_input_total")}</div><div class="v">${amt(r.summary.inputTax)}</div></div>
<div class="tile"><div class="muted">${pay.lt(0) ? t(L, "vat_refund") : t(L, "vat_payable")}</div><div class="v ${pay.lt(0) ? "ok" : ""}">${amt(pay.abs())}</div></div>
</div>
<h2>${t(L, "vat_output_h")}</h2>
${table(r.summary.output, r.summary.outputTax, "vat_output_total")}
<h2>${t(L, "vat_input_h")}</h2>
${table(r.summary.input, r.summary.inputTax, "vat_input_total")}
${unknown ? h`<p class="muted">${t(L, "vat_unknown_hint")}</p>` : ""}
<h2>${t(L, "vat_codes_h")}</h2>
${r.summary.codes.length ? h`<div class="scroll"><table><thead><tr><th>${t(L, "vat_col_code")}</th><th>${t(L, "vat_col_dir")}</th><th class="n">${t(L, "vat_col_base")}</th><th class="n">${t(L, "vat_col_tax")}</th></tr></thead><tbody>
${r.summary.codes.map((c) => h`<tr><td><span class="mono">${c.code}</span> ${nameOf(c.code)}</td><td>${t(L, c.direction === "output" ? "vat_dir_output" : "vat_dir_input")}</td><td class="n">${amt(c.base)}</td><td class="n">${amt(c.tax)}</td></tr>`)}
</tbody></table></div>` : h`<p class="muted">${t(L, "vat_codes_none")}</p>`}
${r.summary.uncoded ? h`<p class="bad">${t(L, "vat_uncoded", { n: String(r.summary.uncoded) })}</p>` : ""}
<p class="muted"><a href="${path("tax-codes")}">${t(L, "nav_tax_codes")}</a> · ${t(L, "vat_codes_hint")}</p>
<div class="card"><dl class="z">
<dt>${t(L, "vat_settled", { n: String(r.summary.settlementEntries) })}</dt><dd>${amt(r.summary.settled)}</dd>
<dt>${t(L, "vat_balance_end", { d: period.to })}</dt><dd>${amt(r.balanceEnd)}</dd>
</dl><p class="muted">${t(L, "vat_balance_hint")}</p></div>
<p class="muted">${t(L, "vat_not_declaration")}</p>
<p><a class="btn" href="${path(`reports/vat-return?p=${period.key}`)}">${t(L, "vr_open")}</a></p>`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_vat"), body, "vat"));
  });
}
