"use server";

/**
 * Действия «Моей жизни» (слайс JH). Калитка — сам сеанс: это его летопись, ни роли,
 * ни предприятия тут нет. Проверки стоят в действиях, а не скрытием кнопки — серверное
 * действие вызывается прямым запросом (дыра BA).
 */
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireOwnAccount } from "@/lib/account/gate";
import { LIFE_CONSENT_VERSION, MARKS_PER_DAY, isHideableKind, parseMark } from "@/lib/life/rules";
import { ownsLifeSource } from "@/lib/life/read";
import { dayKey, lifeTimezone } from "@/lib/life/rules";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import { TRIP_LIVE_MAX, TRIP_TTL_DAYS, newTripToken, parseTrip, tripTokenHash } from "@/lib/life/trip";

type Result = { ok: true } | { ok: false; reason: string };

function touch() {
  revalidatePath("/[locale]/cabinet/life", "page");
}

async function enabledUser(): Promise<{ ok: true; userId: string } | { ok: false; reason: string }> {
  const me = await requireOwnAccount();
  if (!me.ok) return me;
  const u = await prisma.user.findUnique({ where: { id: me.userId }, select: { lifeEnabledAt: true } });
  if (!u?.lifeEnabledAt) return { ok: false, reason: "disabled" };
  return me;
}

export async function enableLife(): Promise<Result> {
  const me = await requireOwnAccount();
  if (!me.ok) return me;
  await prisma.user.update({
    where: { id: me.userId },
    data: { lifeEnabledAt: new Date(), lifeConsentVersion: LIFE_CONSENT_VERSION },
  });
  touch();
  return { ok: true };
}

/** Выключение стирает всё, что хранит раздел: отметки и список скрытого. Чеки, записи
 *  и подарки — факты других разделов, и они остаются там, где были. */
export async function disableLife(): Promise<Result> {
  const me = await requireOwnAccount();
  if (!me.ok) return me;
  await prisma.$transaction([
    prisma.lifeMark.deleteMany({ where: { userId: me.userId } }),
    prisma.lifeHidden.deleteMany({ where: { userId: me.userId } }),
    // выключенная летопись не показывается и по ссылкам поездок
    prisma.lifeTrip.deleteMany({ where: { userId: me.userId } }),
    prisma.user.update({ where: { id: me.userId }, data: { lifeEnabledAt: null, lifeConsentVersion: null } }),
  ]);
  touch();
  return { ok: true };
}

export async function addLifeMark(raw: { lat?: unknown; lon?: unknown; placeLabel?: unknown; note?: unknown }): Promise<Result> {
  const me = await enabledUser();
  if (!me.ok) return me;
  const parsed = parseMark(raw);
  if (!parsed.ok) return parsed;
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const today = await prisma.lifeMark.count({ where: { userId: me.userId, createdAt: { gte: since } } });
  if (today >= MARKS_PER_DAY) return { ok: false, reason: "too_many_today" };
  await prisma.lifeMark.create({ data: { userId: me.userId, ...parsed.value } });
  touch();
  return { ok: true };
}

export async function deleteLifeMark(id: unknown): Promise<Result> {
  const me = await enabledUser();
  if (!me.ok) return me;
  if (typeof id !== "string") return { ok: false, reason: "not_found" };
  const r = await prisma.lifeMark.deleteMany({ where: { id, userId: me.userId } });
  if (r.count === 0) return { ok: false, reason: "not_found" };
  touch();
  return { ok: true };
}

export async function setLifeHidden(kind: unknown, refId: unknown, hidden: boolean): Promise<Result> {
  const me = await enabledUser();
  if (!me.ok) return me;
  if (!isHideableKind(kind)) return { ok: false, reason: "kind_invalid" };
  if (typeof refId !== "string") return { ok: false, reason: "not_found" };
  if (!(await ownsLifeSource(me.userId, kind, refId))) return { ok: false, reason: "not_found" };
  if (hidden) {
    await prisma.lifeHidden.upsert({
      where: { userId_kind_refId: { userId: me.userId, kind, refId } },
      create: { userId: me.userId, kind, refId },
      update: {},
    });
  } else {
    await prisma.lifeHidden.deleteMany({ where: { userId: me.userId, kind, refId } });
  }
  touch();
  return { ok: true };
}

const ORIGIN = (process.env.PUBLIC_ORIGIN ?? "https://trientes.org").replace(/\/+$/, "");

function tripUrl(locale: unknown, token: string): string {
  const loc = typeof locale === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(locale) ? locale : "en";
  return `${ORIGIN}/${loc}/trip/${token}`;
}

/**
 * Поделиться поездкой (слайс JL): ссылка показывается один раз, в базе — только sha256.
 * Живых ссылок не больше десяти: каждая — дверь наружу из приватной летописи.
 */
export async function createLifeTrip(raw: {
  title?: unknown;
  fromDay?: unknown;
  toDay?: unknown;
  locale?: unknown;
}): Promise<{ ok: true; url: string } | { ok: false; reason: string }> {
  const me = await enabledUser();
  if (!me.ok) return me;
  const u = await prisma.user.findUnique({ where: { id: me.userId }, select: { timezone: true } });
  const { tz } = lifeTimezone(u?.timezone);
  const parsed = parseTrip(raw, dayKey(new Date(), tz));
  if (!parsed.ok) return parsed;
  const live = await prisma.lifeTrip.count({ where: { userId: me.userId, revokedAt: null, expiresAt: { gt: new Date() } } });
  if (live >= TRIP_LIVE_MAX) return { ok: false, reason: "too_many" };
  const token = newTripToken();
  await prisma.lifeTrip.create({
    data: {
      userId: me.userId,
      title: parsed.title,
      fromDay: parsed.fromDay,
      toDay: parsed.toDay,
      tokenHash: tripTokenHash(token),
      expiresAt: new Date(Date.now() + TRIP_TTL_DAYS * 86400000),
    },
  });
  touch();
  return { ok: true, url: tripUrl(raw.locale, token) };
}

/** Новая ссылка той же поездки: прежняя гаснет, срок начинается заново. */
export async function renewLifeTrip(id: unknown, locale: unknown): Promise<{ ok: true; url: string } | { ok: false; reason: string }> {
  const me = await enabledUser();
  if (!me.ok) return me;
  if (typeof id !== "string") return { ok: false, reason: "not_found" };
  const token = newTripToken();
  const r = await prisma.lifeTrip.updateMany({
    where: { id, userId: me.userId },
    data: { tokenHash: tripTokenHash(token), revokedAt: null, expiresAt: new Date(Date.now() + TRIP_TTL_DAYS * 86400000) },
  });
  if (r.count === 0) return { ok: false, reason: "not_found" };
  touch();
  return { ok: true, url: tripUrl(locale, token) };
}

export async function revokeLifeTrip(id: unknown): Promise<Result> {
  const me = await enabledUser();
  if (!me.ok) return me;
  if (typeof id !== "string") return { ok: false, reason: "not_found" };
  const r = await prisma.lifeTrip.updateMany({ where: { id, userId: me.userId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (r.count === 0) return { ok: false, reason: "not_found" };
  touch();
  return { ok: true };
}
