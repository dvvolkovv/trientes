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

export type Multipart = { fields: URLSearchParams; files: Map<string, { filename: string; data: Buffer }> };

/**
 * Форма с файлом (загрузка выписки). Своего разборщика multipart у Fastify нет, а ради
 * одной формы зависимость не нужна: части разделены границей, у части — заголовки и тело.
 */
export function parseMultipart(body: unknown, contentType: string | undefined): Multipart | null {
  if (!Buffer.isBuffer(body)) return null;
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType ?? "");
  const boundary = m?.[1] ?? m?.[2]?.trim();
  if (!boundary) return null;
  const sep = Buffer.from(`--${boundary}`);
  const out: Multipart = { fields: new URLSearchParams(), files: new Map() };
  let pos = body.indexOf(sep);
  if (pos < 0) return null;
  while (true) {
    pos += sep.length;
    if (body.subarray(pos, pos + 2).toString() === "--") break;
    if (body.subarray(pos, pos + 2).toString() === "\r\n") pos += 2;
    const next = body.indexOf(sep, pos);
    if (next < 0) return null;
    const part = body.subarray(pos, next - 2); // без CRLF перед границей
    const headEnd = part.indexOf("\r\n\r\n");
    if (headEnd < 0) return null;
    const head = part.subarray(0, headEnd).toString("utf8");
    const data = part.subarray(headEnd + 4);
    const disp = /content-disposition:[^\r\n]*/i.exec(head)?.[0] ?? "";
    const name = /\bname="([^"]*)"/i.exec(disp)?.[1];
    const filename = /\bfilename="([^"]*)"/i.exec(disp)?.[1];
    if (name) {
      if (filename !== undefined) out.files.set(name, { filename, data: Buffer.from(data) });
      else out.fields.append(name, data.toString("utf8"));
    }
    pos = next;
  }
  return out;
}
