import type { FastifyReply, FastifyRequest } from "fastify";
import type { PanelSession, Tenant } from "@prisma/client";
import { h, raw, type Html } from "./html.js";
import { t, type PanelKey } from "./i18n.js";
import type { PanelLocale } from "./format.js";

// Общее у страниц, которые пишут (кассы, счета): сообщение после формы и вход писателя.
// Писать может роль EDIT и только формой этого сеанса (токен выведен из сеанса).

export type Sess = PanelSession & { tenant: Tenant };

export function form(body: unknown): URLSearchParams {
  return new URLSearchParams(typeof body === "string" ? body : "");
}

/** `?ok=1` — «Сохранено», `?e=<код>` — слова отказа; незнакомый код — общая фраза. */
export function messageOf(L: PanelLocale, q: { e?: string; ok?: string }): Html {
  if (q.ok) return h`<div class="msg ok">${t(L, "saved")}</div>`;
  if (!q.e) return raw("");
  const key = `err_${q.e}` as PanelKey;
  const text = /^[a-z_]{2,40}$/.test(q.e) && t(L, key) !== key ? t(L, key) : t(L, "err_generic");
  return h`<div class="msg bad">${text}</div>`;
}

export function makeWriter(session: (req: FastifyRequest, reply: FastifyReply) => Promise<Sess | null>, csrfOf: (s: Sess) => string) {
  return async function writer(req: FastifyRequest, reply: FastifyReply, back: string): Promise<{ s: Sess; f: URLSearchParams } | null> {
    const s = await session(req, reply); if (!s) return null;
    const f = form(req.body);
    const sep = back.includes("?") ? "&" : "?";
    if (f.get("csrf") !== csrfOf(s)) { reply.redirect(`${back}${sep}e=csrf`, 303); return null; }
    if (s.role !== "EDIT") { reply.redirect(`${back}${sep}e=forbidden`, 303); return null; }
    return { s, f };
  };
}
