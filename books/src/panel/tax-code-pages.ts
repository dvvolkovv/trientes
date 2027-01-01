import type { FastifyInstance } from "fastify";
import { deleteOwnTaxCode, readTaxCodeBook, setOwnTaxCode, setTaxCodeDisabled } from "../country/tax-code-book.js";
import { codeName, TAX_CODE_KINDS, TAX_DIRECTIONS, type EffectiveCode } from "../country/tax-codes.js";
import type { BankPageDeps } from "./bank-pages.js";
import { formatAmount, formatDate, panelLocale, type PanelLocale } from "./format.js";
import { makeWriter, type Sess } from "./forms.js";
import { h, page, raw } from "./html.js";
import { tw } from "./tax-code-words.js";

// Страница «Налоговые коды» (слайс KZ): набор кодов страны, свои коды организации и
// отключение кодов страны. Писать — роль EDIT.

const CODE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,15}$/;

function errText(L: PanelLocale, code: string) {
  const k = `err_${code}`;
  const v = tw(L, k);
  return v === k ? tw(L, "err_generic") : v;
}

export function registerTaxCodePages(app: FastifyInstance, d: BankPageDeps) {
  const { db, path, session, send, ctxOf, actorOf, csrfOf } = d;
  const writer = makeWriter(session, csrfOf);
  const csrfField = (s: Sess) => h`<input type="hidden" name="csrf" value="${csrfOf(s)}">`;

  app.get<{ Querystring: { e?: string; ok?: string; c?: string } }>("/panel/tax-codes", async (req, reply) => {
    const s = await session(req, reply); if (!s) return;
    const L = panelLocale(s.locale);
    const book = await readTaxCodeBook(db, s.tenant);
    const edit = s.role === "EDIT";
    const q = req.query;
    const msg = q.ok === "1" ? h`<div class="msg ok">${tw(L, "saved")}</div>`
      : q.ok === "d" ? h`<div class="msg ok">${tw(L, "removed")}</div>`
      : q.ok === "s" ? h`<div class="msg ok">${tw(L, "switched")}</div>`
      : q.e && /^[a-z_]{2,40}$/.test(q.e) ? h`<div class="msg bad">${errText(L, q.e)}</div>` : raw("");
    const c = book.country ?? "—";
    const src = book.packSource === "pack" ? tw(L, "src_pack", { c }) : book.packSource === "derived" ? tw(L, "src_derived", { c }) : tw(L, "src_none");
    const valid = (x: EffectiveCode) => x.from && x.to ? tw(L, "between", { a: formatDate(x.from, L), b: formatDate(x.to, L) })
      : x.from ? tw(L, "since", { d: formatDate(x.from, L) }) : x.to ? tw(L, "until", { d: formatDate(x.to, L) }) : tw(L, "always");
    const rate = (x: EffectiveCode) => (x.rate === null ? "—" : `${formatAmount(String(x.rate), L, x.rate % 1 ? 1 : 0)} %`);
    const actions = (x: EffectiveCode) => {
      if (!edit) return raw("");
      const btn = (act: string, label: string, ghost = true) => h`<form method="post" action="${path(`tax-codes/${encodeURIComponent(x.code)}/${act}`)}" style="display:inline">${csrfField(s)}<button type="submit"${ghost ? raw(' class="ghost"') : ""}>${label}</button></form>`;
      return h`${x.disabled ? btn("enable", tw(L, "enable")) : btn("disable", tw(L, "disable"))}${x.from_ === "own" ? h` ${btn("delete", tw(L, "delete"))}` : ""}`;
    };
    const rows = book.codes.map((x) => h`<tr id="c-${x.code}"${x.disabled ? raw(' class="muted"') : ""}><td class="mono"><b>${x.code}</b></td>
<td>${codeName(x, L)}<br><span class="muted">${tw(L, `k_${x.kind}`)}${x.source ? h` · <a href="${x.source}" rel="noopener noreferrer nofollow" target="_blank">${tw(L, "source")}</a>` : ""}</span></td>
<td>${tw(L, `d_${x.direction}`)}</td><td class="n">${rate(x)}</td><td>${valid(x)}</td>
<td>${tw(L, `origin_${x.from_}`)}${x.reportAs ? h`<br><span class="muted">${tw(L, "report_as_row", { c: x.reportAs })}</span>` : ""}${x.overridesPack ? h`<br><span class="muted">${tw(L, "overrides")}</span>` : ""}${x.disabled ? h`<br><span class="bad">${tw(L, "disabled")}</span>` : ""}</td>
<td>${actions(x)}</td></tr>`);
    const opt = (v: string, label: string, sel = false) => h`<option value="${v}"${sel ? raw(" selected") : ""}>${label}</option>`;
    const form = edit ? h`<h2>${tw(L, "new_h")}</h2><form class="f" method="post" action="${path("tax-codes")}">${csrfField(s)}
<label>${tw(L, "f_code")}<input name="code" maxlength="16" required value="${q.c && CODE.test(q.c) ? q.c : ""}"></label>
<label>${tw(L, "f_name")}<input name="name" maxlength="120"></label>
<label>${tw(L, "f_kind")}<select name="kind">${TAX_CODE_KINDS.map((k) => opt(k, tw(L, `k_${k}`)))}</select></label>
<label>${tw(L, "f_dir")}<select name="direction">${TAX_DIRECTIONS.map((k) => opt(k, tw(L, `d_${k}`), k === "BOTH"))}</select></label>
<label>${tw(L, "f_rate")}<input name="rate" inputmode="decimal" maxlength="6"></label>
<label>${tw(L, "f_from")}<input name="from" type="date"></label>
<label>${tw(L, "f_to")}<input name="to" type="date"></label>
<p class="muted">${tw(L, "f_rate_hint")}</p>
<label>${tw(L, "f_report_as")}<select name="reportAs">${opt("", tw(L, "f_report_as_none"), true)}${book.codes.filter((x) => x.from_ !== "own").map((x) => opt(x.code, `${x.code} · ${codeName(x, L)}`))}</select></label>
<p class="muted">${tw(L, "f_report_as_hint")}</p>
<p class="row"><button type="submit">${tw(L, "save")}</button></p></form>` : h`<p class="muted">${tw(L, "forbidden")}</p>`;
    const body = h`${msg}<p class="muted">${tw(L, "intro")}</p><div class="card"><p>${src}</p><p class="muted">${tw(L, "infer")}</p></div>
<div class="scroll"><table><thead><tr><th>${tw(L, "col_code")}</th><th>${tw(L, "col_kind")}</th><th>${tw(L, "col_dir")}</th><th class="n">${tw(L, "col_rate")}</th><th>${tw(L, "col_valid")}</th><th>${tw(L, "col_from")}</th><th></th></tr></thead>
<tbody>${rows}</tbody></table></div>${form}`;
    return send(reply, 200, page(ctxOf(s), tw(L, "title"), body, "taxcodes"));
  });

  app.post("/panel/tax-codes", async (req, reply) => {
    const back = path("tax-codes");
    const w = await writer(req, reply, back); if (!w) return;
    const f = w.f;
    const L = panelLocale(w.s.locale);
    const name = (f.get("name") ?? "").trim();
    const r = await setOwnTaxCode(db, w.s.tenant, actorOf(w.s), {
      code: f.get("code") ?? "", kind: f.get("kind"), direction: f.get("direction"), rate: f.get("rate") ?? "",
      from: f.get("from") ?? "", to: f.get("to") ?? "", reportAs: f.get("reportAs") ?? "", name: name ? { [L]: name } : undefined,
    }, w.s.userName);
    const code = (f.get("code") ?? "").trim();
    return reply.redirect(r.ok ? `${back}?ok=1#c-${r.code}` : `${back}?e=${r.code}${CODE.test(code) ? `&c=${encodeURIComponent(code)}` : ""}`, 303);
  });

  for (const act of ["disable", "enable", "delete"] as const) {
    app.post<{ Params: { code: string } }>(`/panel/tax-codes/:code/${act}`, async (req, reply) => {
      const back = path("tax-codes");
      const w = await writer(req, reply, back); if (!w) return;
      const code = CODE.test(req.params.code) ? req.params.code : "x";
      const r = act === "delete"
        ? await deleteOwnTaxCode(db, w.s.tenant, actorOf(w.s), code, w.s.userName)
        : await setTaxCodeDisabled(db, w.s.tenant, actorOf(w.s), code, act === "disable", w.s.userName);
      return reply.redirect(r.ok ? `${back}?ok=${act === "delete" ? "d" : "s"}` : `${back}?e=${r.code}`, 303);
    });
  }
}
