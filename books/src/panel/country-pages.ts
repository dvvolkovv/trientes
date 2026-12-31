import type { FastifyInstance } from "fastify";
import { GROUPS, noteIn, valueToText, type ParamValue, type Rate } from "../country/params.js";
import { readRules, setTenantRule, type RuleView } from "../country/rules.js";
import type { BankPageDeps } from "./bank-pages.js";
import { cw } from "./country-words.js";
import { formatAmount, formatDate, panelLocale, ymd, type PanelLocale } from "./format.js";
import { makeWriter, type Sess } from "./forms.js";
import { h, page, raw, type Html } from "./html.js";

// Страница «Правила страны» (слайс KM): подсказка пакета с источником, своё значение
// организации и что действует. Писать — роль EDIT; снять своё — вернуть подсказку.

const KEY = /^[a-z0-9_]{2,40}$/;

function errText(L: PanelLocale, code: string, line?: string): string {
  const k = `err_${code}`;
  const v = cw(L, k, { line: /^\d{1,3}$/.test(line ?? "") ? line! : "?" });
  return v === k ? cw(L, "err_generic") : v;
}

export function showValue(r: RuleView, v: ParamValue | null, L: PanelLocale, currency: string): Html {
  if (v === null || v === undefined) return h`<span class="muted">${cw(L, "none")}</span>`;
  const pct = (n: number) => `${formatAmount(String(n), L, 0)} %`;
  switch (r.def.type) {
    case "rates":
      return h`${(v as Rate[]).map((x, i) => h`${i ? " · " : ""}<span class="mono">${pct(x.rate)}</span>${x.from ? ` ${L === "ru" ? "с" : "from"} ${formatDate(x.from, L)}` : ""}${x.to ? ` ${L === "ru" ? "по" : "to"} ${formatDate(x.to, L)}` : ""}${x.note ? h` <span class="muted">(${x.note})</span>` : ""}`)}`;
    case "money": return h`<span class="mono">${formatAmount(String(v), L, 0)} ${currency}</span>`;
    case "percent": return h`<span class="mono">${pct(Number(v))}</span>`;
    case "int": return h`<span class="mono">${String(v)}</span>`;
    case "bool": return h`${cw(L, v ? "yes" : "no")}`;
    case "choice": return h`${cw(L, `o_${String(v)}`)}`;
    case "list": return h`<ul>${(v as string[]).map((x) => h`<li>${x}</li>`)}</ul>`;
    default: return h`${String(v)}`;
  }
}

export function registerCountryPages(app: FastifyInstance, d: BankPageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const writer = makeWriter(session, csrfOf);
  const csrfField = (s: Sess) => h`<input type="hidden" name="csrf" value="${csrfOf(s)}">`;

  app.get<{ Querystring: { e?: string; ok?: string; line?: string; k?: string } }>("/panel/country", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const book = await readRules(db, s.tenant);
    const edit = s.role === "EDIT";
    const currency = book.pack?.currency ?? s.tenant.baseCurrency ?? "";
    const q = req.query;
    const msg = q.ok === "1" ? h`<div class="msg ok">${cw(L, "saved")}</div>`
      : q.ok === "r" ? h`<div class="msg ok">${cw(L, "restored")}</div>`
      : q.e && /^[a-z_]{2,40}$/.test(q.e) ? h`<div class="msg bad">${errText(L, q.e, q.line)}</div>` : raw("");

    if (!book.country) return send(reply, 200, page(ctxOf(s), cw(L, "title"), h`${msg}<p class="muted">${cw(L, "no_country")}</p>`, "country"));

    const head = book.pack
      ? h`<div class="card"><p><b>${book.country}</b> · ${book.pack.currency}</p>
<p class="${book.pack.status === "VERIFIED" ? "ok" : "bad"}">${book.pack.status === "VERIFIED" ? cw(L, "verified", { by: book.pack.verifiedBy ?? "—", d: book.pack.verifiedAt ? formatDate(ymd(book.pack.verifiedAt), L) : "—" }) : cw(L, "draft")}</p>
<p class="muted">${cw(L, "checked_on", { d: formatDate(book.pack.checkedOn, L) })}</p></div>`
      : h`<div class="card"><p class="muted">${cw(L, "no_pack", { c: book.country })}</p></div>`;

    const input = (r: RuleView) => {
      const cur = valueToText(r.def, r.effective);
      switch (r.def.type) {
        case "rates": return h`<label>${cw(L, "own")}<textarea name="v" rows="5">${cur}</textarea></label><p class="muted">${cw(L, "rates_help")}</p>`;
        case "list": return h`<label>${cw(L, "own")}<textarea name="v" rows="6">${cur}</textarea></label><p class="muted">${cw(L, "list_help")}</p>`;
        case "text": return h`<label>${cw(L, "own")}<textarea name="v" rows="3">${cur}</textarea></label>`;
        case "bool": return h`<label>${cw(L, "own")}<select name="v">${["yes", "no"].map((o) => h`<option value="${o}"${cur === o ? raw(" selected") : ""}>${cw(L, o)}</option>`)}</select></label>`;
        case "choice": return h`<label>${cw(L, "own")}<select name="v">${(r.def.options ?? []).map((o) => h`<option value="${o}"${cur === o ? raw(" selected") : ""}>${cw(L, `o_${o}`)}</option>`)}</select></label>`;
        default: return h`<label>${cw(L, "own")}<input name="v" inputmode="decimal" value="${cur}" maxlength="20"></label>`;
      }
    };

    const card = (r: RuleView) => {
      const key = r.def.key;
      const note = noteIn(r.hint?.note, L);
      const hintBlock = r.hint
        ? h`${r.from === "own" ? h`<p class="muted">${cw(L, "hint")}:</p><div>${showValue(r, r.hint.value, L, currency)}</div>` : ""}${note ? h`<p class="muted">${note}</p>` : ""}${r.hint.source ? h`<p class="muted">${cw(L, "source")}: <a href="${r.hint.source}" rel="noopener noreferrer nofollow" target="_blank" class="mono">${new URL(r.hint.source).hostname}</a></p>` : ""}`
        : raw("");
      const ownBlock = r.own
        ? h`${r.own.note ? h`<p class="muted">${r.own.note}</p>` : ""}${r.own.setBy ? h`<p class="muted">${cw(L, "set_by", { who: r.own.setBy, d: formatDate(ymd(r.own.setAt), L) })}</p>` : ""}`
        : raw("");
      const form = edit
        ? h`<details${q.k === key && q.e ? raw(" open") : ""}><summary>${cw(L, "edit")}</summary><form method="post" action="${path(`country/${key}`)}">${csrfField(s)}${input(r)}
${r.def.ownDoor ? h`<p class="muted">${cw(L, "method_hint")}</p>` : h`<label>${cw(L, "note")}<input name="note" maxlength="500" value="${r.own?.note ?? ""}"></label>`}
<p class="row"><button type="submit">${cw(L, "save")}</button></p></form>
${r.own && r.hint ? h`<form method="post" action="${path(`country/${key}/restore`)}">${csrfField(s)}<button class="ghost" type="submit">${cw(L, "restore")}</button></form>` : ""}</details>`
        : raw("");
      return h`<div class="card" id="${key}"><p><b>${cw(L, `p_${key}`)}</b> · <span class="${r.from === "own" ? "ok" : "muted"}">${cw(L, "applies")}: ${cw(L, r.from === "own" ? "from_own" : r.from === "pack" ? "from_pack" : "none")}</span></p>
<div>${showValue(r, r.effective, L, currency)}</div>${hintBlock}${ownBlock}${form}</div>`;
    };

    const body = h`${msg}<p class="muted">${cw(L, "intro")}</p>${head}
${GROUPS.map((g) => h`<h2>${cw(L, `g_${g}`)}</h2>${book.rules.filter((r) => r.def.group === g).map(card)}`)}
${edit ? "" : h`<p class="muted">${cw(L, "forbidden")}</p>`}`;
    return send(reply, 200, page(ctxOf(s), cw(L, "title"), body, "country"));
  });

  app.post<{ Params: { key: string } }>("/panel/country/:key", async (req, reply) => {
    const key = KEY.test(req.params.key) ? req.params.key : "x";
    const back = path("country");
    const w = await writer(req, reply, back); if (!w) return;
    const r = await setTenantRule(db, w.s.tenant, actorOf(w.s), { key, text: w.f.get("v") ?? "", note: w.f.get("note"), byName: w.s.userName });
    return reply.redirect(r.ok ? `${back}?ok=1#${key}` : `${back}?e=${r.code}&k=${key}${r.line ? `&line=${r.line}` : ""}#${key}`, 303);
  });

  app.post<{ Params: { key: string } }>("/panel/country/:key/restore", async (req, reply) => {
    const key = KEY.test(req.params.key) ? req.params.key : "x";
    const back = path("country");
    const w = await writer(req, reply, back); if (!w) return;
    const r = await setTenantRule(db, w.s.tenant, actorOf(w.s), { key, text: null, byName: w.s.userName });
    return reply.redirect(r.ok ? `${back}?ok=r#${key}` : `${back}?e=${r.code}&k=${key}#${key}`, 303);
  });
}
