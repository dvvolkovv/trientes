"use server";

import { revalidatePath } from "next/cache";
import { requireOwner } from "@/lib/authz/guard";
import { prisma } from "@/lib/prisma";
import { booksAdminCall, booksAdminConfigured } from "@/lib/books/admin";

/**
 * Страновые пакеты Trientes Books глазами владельца платформы (слайс KM): правка подсказки,
 * снятие, подпись консультанта и посев. Пишет сервис, сайт лишь зовёт его админ-дверь.
 */

export type PackResult = { ok: true } | { ok: false; code: string; line?: number };
const COUNTRY = /^[A-Z]{2}$/;
const KEY = /^[a-z0-9_]{2,40}$/;

async function who(): Promise<{ name: string } | null> {
  const g = await requireOwner();
  if (!g.ok) return null;
  const u = await prisma.user.findUnique({ where: { id: g.userId }, select: { username: true, name: true } });
  return { name: u?.username ? `@${u.username}` : u?.name ?? g.userId };
}

function done(r: { status: number; body: { ok?: boolean; code?: string; line?: number } }): PackResult {
  revalidatePath("/[locale]/admin/country-profiles/books", "page");
  if (r.body.ok) return { ok: true };
  return { ok: false, code: r.body.code ?? "failed", ...(r.body.line ? { line: r.body.line } : {}) };
}

export async function saveBooksPackValue(input: {
  country: string; key: string; text: string | null; source?: string; note?: string; noteLocale?: string; currency?: string;
}): Promise<PackResult> {
  const me = await who();
  if (!me) return { ok: false, code: "forbidden" };
  if (!booksAdminConfigured()) return { ok: false, code: "not_configured" };
  const c = input.country.trim().toUpperCase();
  if (!COUNTRY.test(c) || !KEY.test(input.key)) return { ok: false, code: "bad_input" };
  return done(await booksAdminCall("PUT", `/admin/country-packs/${c}/${input.key}`, {
    text: input.text, source: input.source, note: input.note, note_locale: input.noteLocale, currency: input.currency, by: me.name,
  }));
}

export async function verifyBooksPack(input: { country: string; verifiedBy: string | null }): Promise<PackResult> {
  const me = await who();
  if (!me) return { ok: false, code: "forbidden" };
  if (!booksAdminConfigured()) return { ok: false, code: "not_configured" };
  const c = input.country.trim().toUpperCase();
  if (!COUNTRY.test(c)) return { ok: false, code: "bad_input" };
  return done(await booksAdminCall("POST", `/admin/country-packs/${c}/verify`, { verified_by: input.verifiedBy, by: me.name }));
}

/** Решение по предложению консультанта (слайс LC): принять — подсказка пакета, отклонить — с причиной. */
export async function decideBooksProposal(input: { id: string; accept: boolean; reason?: string }): Promise<PackResult> {
  const me = await who();
  if (!me) return { ok: false, code: "forbidden" };
  if (!booksAdminConfigured()) return { ok: false, code: "not_configured" };
  if (!/^[a-z0-9]{10,40}$/.test(input.id)) return { ok: false, code: "bad_input" };
  return done(await booksAdminCall("POST", `/admin/country-proposals/${input.id}/decide`, { accept: input.accept, reason: input.reason, by: me.name }));
}
