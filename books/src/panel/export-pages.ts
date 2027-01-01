import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { audit } from "../audit.js";
import {
  DATE_FORMATS, DATEV_CHARTS, DATEV_HINTS, buildDatev, buildLedgerCsv, buildSaft, encodeCp1252, formatBlock,
  isTarget, readSettings, saftBlock, usedCodes,
  type DatevSettings, type ExpEntry, type FormatBlock, type QbSettings, type Target, type XeroSettings,
} from "../core/ledger-formats.js";
import { loadExportEntries, saveExportSettings, saveRequisites, tenantRequisites } from "../core/ledger-exports.js";
import type { BankPageDeps } from "./bank-pages.js";
import { dateParam, monthStartOf, panelLocale, ymd, type PanelLocale } from "./format.js";
import { makeWriter, messageOf, type Sess } from "./forms.js";
import { h, page, raw, type Html } from "./html.js";
import { t, type PanelKey } from "./i18n.js";

// Выгрузки в панели (слайс KR): CSV журнала и ведомости, DATEV, Xero, QuickBooks Online и
// SAF-T. Переехали сюда из кабинета предприятия на Trientes. Настройки и соответствие
// счетов правит и файлы скачивает роль EDIT; причина, по которой файла нет, названа до
// нажатия тем же `formatBlock`, что проверит маршрут.

const TARGET_LABEL: Record<Target, string> = { datev: "DATEV", xero: "Xero", quickbooks: "QuickBooks Online" };

export function registerExportPages(app: FastifyInstance, d: BankPageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const writer = makeWriter(session, csrfOf);
  const csrfField = (s: Sess) => h`<input type="hidden" name="csrf" value="${csrfOf(s)}">`;

  function range(q: { from?: unknown; to?: unknown }) {
    const now = new Date();
    let from = dateParam(q.from, monthStartOf(now));
    let to = dateParam(q.to, ymd(now));
    if (from > to) [from, to] = [to, from];
    return { from, to };
  }
  const slug = (s: string) => s.normalize("NFKD").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "books";

  function blockText(L: PanelLocale, b: FormatBlock, names: Map<string, string>): Html {
    if (b.reason === "accounts_missing") {
      return h`<p class="bad">${t(L, "exp_block_accounts_missing")}</p><p class="muted">${b.accounts.map((c) => `${c} ${names.get(c) ?? ""}`.trim()).join(" · ")}</p>`;
    }
    return h`<p class="${b.reason === "nothing_to_export" ? "muted" : "bad"}">${t(L, `exp_block_${b.reason}` as PanelKey)}</p>`;
  }

  /** Поля соответствия: счета с проводками в периоде плюс названные прежде. */
  function accountFields(L: PanelLocale, codes: string[], names: Map<string, string>, mapped: Record<string, string>, hint?: (code: string) => string | undefined): Html {
    if (!codes.length) return h`<p class="muted">${t(L, "exp_no_accounts")}</p>`;
    return h`<div class="scroll"><table><thead><tr><th>${t(L, "exp_our_account")}</th><th>${t(L, "exp_their_account")}</th></tr></thead><tbody>
${codes.map((c) => h`<tr><td>${c} ${names.get(c) ?? ""}</td><td><input name="a:${c}" value="${mapped[c] ?? ""}" maxlength="100" placeholder="${hint?.(c) ?? ""}" autocomplete="off" spellcheck="false" aria-label="${c}"></td></tr>`)}
</tbody></table></div>`;
  }

  app.get<{ Querystring: { from?: string; to?: string; e?: string; ok?: string; acc?: string } }>("/panel/exports", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const { from, to } = range(req.query);
    const q = `from=${from}&to=${to}`;
    const periodForm = h`<form class="f" method="get" action="${path("exports")}"><label>${t(L, "from")}<input type="date" name="from" value="${from}"></label><label>${t(L, "to")}<input type="date" name="to" value="${to}"></label><button type="submit">${t(L, "show")}</button></form>`;
    if (s.role !== "EDIT") {
      return send(reply, 200, page(ctxOf(s), t(L, "nav_exports"), h`<p>${t(L, "export_forbidden")}</p>`, "exports"));
    }
    const tenant = s.tenant;
    const [{ entries, tooMany }, accounts] = await Promise.all([
      loadExportEntries(db, tenant.id, from, to),
      db.account.findMany({ where: { tenantId: tenant.id, postable: true }, select: { code: true, name: true, systemKey: true } }),
    ]);
    const names = new Map(accounts.map((a) => [a.code, a.name]));
    const keyOf = new Map(accounts.map((a) => [a.code, a.systemKey]));
    const settings = readSettings(tenant.exportSettings);
    const used = usedCodes(entries);
    const err = req.query.e === "account_invalid" && req.query.acc && /^[\w.\-]{1,40}$/.test(req.query.acc)
      ? h`<div class="msg bad">${t(L, "err_account_invalid_at", { c: req.query.acc })}</div>` : messageOf(L, req.query);

    const fieldCodes = (target: Target) =>
      [...new Set([...used, ...Object.keys(settings[target]?.accounts ?? {})])].filter((c) => names.has(c)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

    const state = (target: Target) => {
      if (tooMany) return h`<p class="bad">${t(L, "exp_block_too_many")}</p>`;
      const b = formatBlock(target, { settings, baseCurrency: tenant.baseCurrency, entries, from, to });
      if (b) return blockText(L, b, names);
      return h`<p><a class="btn" href="${path(`exports/${target === "datev" ? "datev.csv" : `${target}.csv`}?${q}`)}">${t(L, "exp_download", { f: TARGET_LABEL[target] })}</a></p>`;
    };

    const datev = settings.datev;
    const chartNow = datev?.chart ?? "SKR03";
    const datevHint = (c: string) => (chartNow === "OWN" ? undefined : DATEV_HINTS[chartNow][keyOf.get(c) ?? ""]);
    const datevForm = h`<details${datev ? "" : raw(" open")}><summary>${t(L, "exp_settings")}</summary>
<form method="post" action="${path(`exports/settings/datev?${q}`)}">${csrfField(s)}
<div class="row"><label>${t(L, "exp_datev_chart")}<select name="chart">${DATEV_CHARTS.map((c) => h`<option value="${c}"${c === chartNow ? raw(" selected") : ""}>${c === "OWN" ? t(L, "exp_datev_own") : c}</option>`)}</select></label>
<label>${t(L, "exp_datev_advisor")}<input name="advisor" inputmode="numeric" maxlength="7" value="${datev?.advisor ?? ""}" required></label>
<label>${t(L, "exp_datev_client")}<input name="client" inputmode="numeric" maxlength="5" value="${datev?.client ?? ""}" required></label>
<label>${t(L, "exp_datev_fiscal")}<input name="fiscalStartMonth" type="number" min="1" max="12" value="${datev?.fiscalStartMonth ?? 1}"></label></div>
<label class="check"><input type="checkbox" name="fill" value="1" checked> ${t(L, "exp_datev_fill")}</label>
${accountFields(L, fieldCodes("datev"), names, datev?.accounts ?? {}, datevHint)}
<p><button type="submit">${t(L, "exp_save")}</button></p></form>
<p class="muted">${t(L, "exp_datev_note")}</p></details>`;

    const csvForm = (target: "xero" | "quickbooks") => {
      const set = settings[target] as XeroSettings | QbSettings | undefined;
      return h`<details${set ? "" : raw(" open")}><summary>${t(L, "exp_settings")}</summary>
<form method="post" action="${path(`exports/settings/${target}?${q}`)}">${csrfField(s)}
<div class="row"><label>${t(L, "exp_date_format")}<select name="dateFormat">${DATE_FORMATS.map((f) => h`<option value="${f}"${f === (set?.dateFormat ?? "DMY") ? raw(" selected") : ""}>${f === "DMY" ? "31/12/2026" : "12/31/2026"}</option>`)}</select></label>
${target === "xero" ? h`<label>${t(L, "exp_xero_tax_rate")}<input name="taxRate" maxlength="50" value="${(set as XeroSettings | undefined)?.taxRate ?? ""}" placeholder="No VAT" required></label>` : ""}</div>
${accountFields(L, fieldCodes(target), names, set?.accounts ?? {})}
<p><button type="submit">${t(L, "exp_save")}</button></p></form>
<p class="muted">${t(L, target === "xero" ? "exp_xero_note" : "exp_qb_note")}</p></details>`;
    };

    const req0 = tenantRequisites(tenant);
    const saftState = tooMany ? h`<p class="bad">${t(L, "exp_block_too_many")}</p>` : (() => {
      const b = saftBlock({ country: tenant.country, req: req0, baseCurrency: tenant.baseCurrency, entries });
      return b ? blockText(L, b, names) : h`<p><a class="btn" href="${path(`exports/saft.xml?${q}`)}">${t(L, "exp_download", { f: "SAF-T" })}</a></p>`;
    })();
    const fromSrc = new Set(tenant.requisitesFromSource);
    const reqField = (k: keyof typeof req0, key: PanelKey) => h`<label>${t(L, key)}${fromSrc.has(k) ? h` <span class="muted">· ${t(L, "exp_req_from_trientes")}</span>` : ""}<input name="${k}" value="${req0[k] ?? ""}" maxlength="200"></label>`;
    const saftForm = h`<details${req0.registrationNumber || req0.taxNumber ? "" : raw(" open")}><summary>${t(L, "exp_requisites")}</summary>
<form method="post" action="${path(`exports/requisites?${q}`)}">${csrfField(s)}<div class="row">
${reqField("legalName", "exp_req_legal")}${reqField("registrationNumber", "exp_req_reg")}${reqField("taxNumber", "exp_req_tax")}
${reqField("street", "exp_req_street")}${reqField("postalCode", "exp_req_postal")}${reqField("city", "exp_req_city")}</div>
${fromSrc.size ? h`<p class="muted">${t(L, "exp_req_source_hint")}</p>` : ""}
<p><button type="submit">${t(L, "exp_save")}</button></p></form></details>`;

    const body = h`${err}${periodForm}
<h2>${t(L, "exp_csv_title")}</h2><p class="muted">${t(L, "exports_intro")}</p>
<div class="row"><a class="btn" href="${path(`exports/journal.csv?${q}`)}">${t(L, "export_journal")}</a><a class="btn" href="${path(`exports/trial-balance.csv?${q}`)}">${t(L, "export_tb")}</a></div>
<h2>DATEV</h2><div class="card"><p class="muted">${t(L, "exp_datev_intro")}</p>${state("datev")}${datevForm}</div>
<h2>Xero</h2><div class="card"><p class="muted">${t(L, "exp_xero_intro")}</p>${state("xero")}${csvForm("xero")}</div>
<h2>QuickBooks Online</h2><div class="card"><p class="muted">${t(L, "exp_qb_intro")}</p>${state("quickbooks")}${csvForm("quickbooks")}</div>
<h2>SAF-T</h2><div class="card"><p class="muted">${t(L, "exp_saft_intro")}</p>${saftState}${saftForm}</div>
<p class="muted">${t(L, "exp_not_tried")}</p>`;
    return send(reply, 200, page(ctxOf(s), t(L, "nav_exports"), body, "exports"));
  });

  app.post<{ Params: { target: string }; Querystring: { from?: string; to?: string } }>("/panel/exports/settings/:target", async (req, reply) => {
    const { from, to } = range(req.query);
    const back = path(`exports?from=${from}&to=${to}`);
    const w = await writer(req, reply, back); if (!w) return;
    if (!isTarget(req.params.target)) return reply.redirect(`${back}&e=generic`, 303);
    const accounts: Record<string, string> = {};
    const fields: Record<string, unknown> = {};
    for (const [k, v] of w.f.entries()) {
      if (k.startsWith("a:")) accounts[k.slice(2)] = v;
      else if (k !== "csrf" && k !== "fill") fields[k] = v;
    }
    const r = await saveExportSettings(db, w.s.tenant, actorOf(w.s), req.params.target, { fields, accounts, fillHints: w.f.get("fill") === "1", byName: w.s.userName });
    if (r.ok) return reply.redirect(`${back}&ok=1`, 303);
    return reply.redirect(`${back}&e=${r.code}${r.account ? `&acc=${encodeURIComponent(r.account)}` : ""}`, 303);
  });

  app.post<{ Querystring: { from?: string; to?: string } }>("/panel/exports/requisites", async (req, reply) => {
    const { from, to } = range(req.query);
    const back = path(`exports?from=${from}&to=${to}`);
    const w = await writer(req, reply, back); if (!w) return;
    const r = await saveRequisites(db, w.s.tenant, actorOf(w.s), Object.fromEntries(w.f.entries()), w.s.userName);
    return reply.redirect(r.ok ? `${back}&ok=1` : `${back}&e=${r.code}`, 303);
  });

  /** Вход в файл: роль EDIT и тот же `formatBlock`, что у экрана. */
  async function fileGuard(req: FastifyRequest, reply: FastifyReply): Promise<{ s: Sess; from: string; to: string; entries: ExpEntry[] } | null> {
    const s = await session(req, reply); if (!s) return null;
    const L = panelLocale(s.locale);
    if (s.role !== "EDIT") { send(reply, 403, page(ctxOf(s), t(L, "nav_exports"), h`<p>${t(L, "export_forbidden")}</p>`, "exports")); return null; }
    const { from, to } = range(req.query as { from?: string; to?: string });
    const { entries, tooMany } = await loadExportEntries(db, s.tenantId, from, to);
    if (tooMany) { reply.redirect(`${path(`exports?from=${from}&to=${to}`)}&e=too_many`, 303); return null; }
    return { s, from, to, entries };
  }
  const refuse = (reply: FastifyReply, from: string, to: string, b: FormatBlock) =>
    reply.code(409).header("content-type", "application/json").send({ ok: false, code: b.reason, ...(b.reason === "accounts_missing" ? { accounts: b.accounts } : {}), from, to });

  for (const target of ["datev", "xero", "quickbooks"] as const) {
    app.get(`/panel/exports/${target}.csv`, async (req, reply) => {
      const g = await fileGuard(req, reply); if (!g) return;
      const { s, from, to, entries } = g;
      const settings = readSettings(s.tenant.exportSettings);
      const b = formatBlock(target, { settings, baseCurrency: s.tenant.baseCurrency, entries, from, to });
      if (b) return refuse(reply, from, to, b);
      const name = slug(s.tenant.name);
      if (target === "datev") {
        const f = buildDatev({ entries, settings: settings.datev as DatevSettings, from, to, now: new Date(), tenantName: s.tenant.name });
        await audit(db, actorOf(s), "PANEL_EXPORTED", s.tenantId, { name: s.userName, file: "datev", from, to, lines: f.lines });
        return reply.header("content-type", "text/csv; charset=windows-1252")
          .header("content-disposition", `attachment; filename="EXTF_Buchungsstapel_${name}_${from}_${to}.csv"`)
          .header("cache-control", "no-store").send(encodeCp1252(f.body));
      }
      const f = buildLedgerCsv(target, { entries, settings: settings[target] as XeroSettings | QbSettings });
      await audit(db, actorOf(s), "PANEL_EXPORTED", s.tenantId, { name: s.userName, file: target, from, to, lines: f.lines, journals: f.journals });
      return reply.header("content-type", "text/csv; charset=utf-8")
        .header("content-disposition", `attachment; filename="${target === "xero" ? "xero-manual-journals" : "quickbooks-journal-entries"}_${name}_${from}_${to}.csv"`)
        .header("cache-control", "no-store").send(f.body);
    });
  }

  app.get("/panel/exports/saft.xml", async (req, reply) => {
    const g = await fileGuard(req, reply); if (!g) return;
    const { s, from, to, entries } = g;
    const req0 = tenantRequisites(s.tenant);
    const b = saftBlock({ country: s.tenant.country, req: req0, baseCurrency: s.tenant.baseCurrency, entries });
    if (b) return refuse(reply, from, to, b);
    const f = buildSaft({ entries, tenantName: s.tenant.name, country: s.tenant.country!, req: req0, baseCurrency: s.tenant.baseCurrency!, from, to, now: new Date() });
    await audit(db, actorOf(s), "PANEL_EXPORTED", s.tenantId, { name: s.userName, file: "saft", from, to, lines: f.lines, transactions: f.transactions });
    return reply.header("content-type", "application/xml; charset=utf-8")
      .header("content-disposition", `attachment; filename="SAF-T_${slug(s.tenant.name)}_${from}_${to}.xml"`)
      .header("cache-control", "no-store").send(f.body);
  });
}
