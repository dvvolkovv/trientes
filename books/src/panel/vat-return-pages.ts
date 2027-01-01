import type { FastifyInstance } from "fastify";
import type { Dec } from "../core/money.js";
import { fiatDecimals } from "../core/units.js";
import { readVatReturn } from "../core/vat-return.js";
import { vatFiling } from "../core/vat.js";
import { parseVatPeriod, periodOf, prevPeriod, recentPeriods, type VatPeriod } from "../core/vat-rules.js";
import { boxName } from "../country/return-form.js";
import { formatAmount, panelLocale, ymd } from "./format.js";
import { h, page, raw } from "./html.js";
import { snapshotNote } from "./snapshot-note.js";
import { t } from "./i18n.js";
import type { PeriodPageDeps } from "./period-pages.js";

// Декларация НДС по форме страны в панели (слайс LA). Это заполненный черновик бланка:
// числа — из книги по правилам шаблона, подаёт декларацию человек в системе страны.

export function registerVatReturnPages(app: FastifyInstance, d: PeriodPageDeps) {
  const { db, path, session, send, ctxOf } = d;

  app.get<{ Querystring: { p?: string } }>("/panel/reports/vat-return", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const title = t(L, "vr_title");
    const base = s.tenant.baseCurrency;
    if (!base) return send(reply, 200, page(ctxOf(s), title, h`<p class="muted">${t(L, "no_base")}</p>`, "vat"));
    const dp = fiatDecimals(base);
    const amt = (v: Dec | null) => (v === null ? "—" : formatAmount(v.toString(), L, dp));
    const today = ymd(new Date());
    const filing = await vatFiling(db, s.tenant, L);
    const period: VatPeriod = parseVatPeriod(req.query.p) ?? prevPeriod(periodOf(filing.kind, today));
    const r = await readVatReturn(db, s.tenant, period, L);
    const back = h`<p class="muted noprint"><a href="${path(`reports/vat?p=${period.key}`)}">← ${t(L, "nav_vat")}</a></p>`;
    if (!r.form || !r.filled) {
      return send(reply, 200, page(ctxOf(s), title, h`${back}<p class="muted">${t(L, "vr_no_form", { country: s.tenant.country ?? "—" })}</p>`, "vat"));
    }
    const f = r.filled;
    const snapHtml = await snapshotNote(db, s.tenant, r.report.snapshot, L);
    const options = recentPeriods(period.kind, today, 12);
    if (!options.some((o) => o.key === period.key)) options.push(period);
    const label = (p: VatPeriod) => (p.kind === "quarter" ? p.key.replace("-Q", " · Q") : p.key);
    const res = f.result.value;
    const gap = r.gap!;
    const dirWord = (dir: string) => t(L, dir === "output" ? "vat_dir_output" : "vat_dir_input");
    const partWord = (part: string) => t(L, part === "base" ? "vat_col_base" : "vat_col_tax");

    const sections = r.form.sections.map((sec) => h`<h2>${sec.name[L] ?? sec.name.en ?? ""}</h2>
<div class="scroll"><table><thead><tr><th>${t(L, "vr_col_kz")}</th><th>${t(L, "vr_col_line")}</th><th class="n">${t(L, "vr_col_amount")}</th></tr></thead><tbody>
${sec.boxes.map((b) => {
  const v = f.boxes.get(b.id)!;
  const fromBooks = !!(b.base || b.tax);
  const cls = b.result ? ' class="total"' : "";
  return h`<tr${cls}><td class="mono">${b.kz ?? ""}${b.kzTax ? ` / ${b.kzTax}` : ""}</td><td style="overflow-wrap:anywhere;min-width:0">${boxName(b, L)}${b.name.de ? h`<div class="muted" style="font-size:12px">${b.name.de}</div>` : ""}${fromBooks ? "" : h`<div class="muted" style="font-size:12px">${t(L, "vr_manual")}</div>`}</td><td class="n">${b.base ? h`<div><span class="muted" style="font-size:12px;white-space:normal">${t(L, "vat_col_base")}</span><br>${amt(v.base)}</div>` : ""}${b.tax ? h`<div${b.base ? raw(' style="margin-top:6px"') : ""}><span class="muted" style="font-size:12px">${t(L, "vat_col_tax")}</span><br>${amt(v.tax)}</div>` : ""}</td></tr>`;
})}
</tbody></table></div>`);

    const body = h`${back}
<form class="f" method="get" action="${path("reports/vat-return")}">
<label>${t(L, "vat_period")}<select name="p">${options.map((o) => h`<option value="${o.key}"${o.key === period.key ? " selected" : ""}>${label(o)} (${o.from} — ${o.to})</option>`)}</select></label>
<button type="submit">${t(L, "show")}</button></form>
<div class="card">
<p><b>${r.form.name[L] ?? r.form.name.en ?? r.form.key}</b> · ${period.from} — ${period.to}</p>
<p class="muted">${t(L, "vr_version", { v: r.form.version })}${r.form.source ? h` · <a href="${r.form.source}" rel="noopener noreferrer nofollow" target="_blank">${t(L, "vr_source")}</a>` : ""}</p>
<p class="${r.verified ? "ok" : "bad"}">${t(L, r.verified ? "vr_verified" : "vr_draft")}</p>
</div>
${snapHtml}
<div class="grid">
<div class="tile"><div class="muted">${res.lt(0) ? t(L, "vat_refund") : t(L, "vat_payable")} · ${t(L, "vr_col_kz")} ${f.result.id}</div><div class="v ${res.lt(0) ? "ok" : ""}">${amt(res.abs())}</div></div>
<div class="tile"><div class="muted">${t(L, "vr_summary_payable")}</div><div class="v">${amt(r.report.summary.payable)}</div></div>
</div>
${gap.isZero() ? h`<p class="ok">${t(L, "vr_gap_none")}</p>` : h`<p class="msg bad">${t(L, "vr_gap", { gap: amt(gap) })}</p>`}
${f.unmapped.length ? h`<h2>${t(L, "vr_unmapped_h")}</h2><p class="muted">${t(L, "vr_unmapped_hint")}</p>
<div class="scroll"><table><thead><tr><th>${t(L, "vat_col_code")}</th><th>${t(L, "vat_col_dir")}</th><th>${t(L, "vr_col_part")}</th><th class="n">${t(L, "vr_col_amount")}</th></tr></thead><tbody>
${f.unmapped.map((u) => h`<tr><td class="mono">${u.code}</td><td>${dirWord(u.direction)}</td><td>${partWord(u.part)}</td><td class="n">${amt(u.amount)}</td></tr>`)}
</tbody></table></div>` : ""}
${r.report.summary.uncoded ? h`<p class="bad">${t(L, "vat_uncoded", { n: String(r.report.summary.uncoded) })}</p>` : ""}
${r.missingCodes.length ? h`<p class="muted">${t(L, "vr_missing_codes", { codes: r.missingCodes.join(", ") })} · <a href="${path("tax-codes")}">${t(L, "nav_tax_codes")}</a></p>` : ""}
${sections}
<p class="muted">${t(L, "vr_not_filed")}</p>
<p class="muted noprint">${t(L, "vr_print")}</p>`;
    return send(reply, 200, page(ctxOf(s), title, body, "vat"));
  });
}
