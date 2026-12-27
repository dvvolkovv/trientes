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
