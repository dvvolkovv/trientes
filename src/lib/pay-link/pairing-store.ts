/**
 * Сопряжение по QR: работа с базой (слайс ID).
 *
 * Код сопряжения служит **и** доказательством в названии ссылки: человек видит на экране
 * один код, и второй рядом был бы лишней путаницей. Прежний код IA (`PersonalPayCode`)
 * при этом остаётся — им пользуется старый путь «вставить номер руками», и отнимать его
 * у тех, кто уже начал, незачем.
 *
 * Свежесть входа проверяется **при выдаче кода**, а не при приёме: приёмник зовёт кошелёк,
 * у него нашего сеанса нет вовсе. Поэтому дальше в правила уходит время выдачи кода —
 * «личность подтверждена тогда, когда код показан», а живёт он десять минут, то есть
 * меньше четверти часа свежести (`FRESH_LOGIN_MS`).
 */
import { prisma } from "@/lib/prisma";
import { newPairingCode } from "@/lib/pay-link/code";
import { PAIRING_TTL_MS, type PairingTarget } from "@/lib/pay-link/pairing";

/** Больше двадцати кодов в час одному человеку не нужно ни при какой руке. */
export const PAIRINGS_PER_HOUR = 20;

export type StartedPairing = { code: string; expiresAt: Date; createdAt: Date };

const kindOf = (t: PairingTarget) => (t.kind === "personal" ? "PERSONAL" : "COMPANY");
const companyOf = (t: PairingTarget) => (t.kind === "company" ? t.companyId : null);

/**
 * Новый код. Прежние живые гасятся: просьба о новом коде отменяет прежний — иначе на
 * чужом экране остался бы работающий код (прецедент — ссылка сброса пароля).
 */
export async function startPairing(input: {
  userId: string;
  target: PairingTarget;
  now?: Date;
}): Promise<StartedPairing | { error: "too_many" }> {
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - 60 * 60 * 1000);
  const recent = await prisma.walletPairing.count({
    where: { userId: input.userId, createdAt: { gte: since } },
  });
  if (recent >= PAIRINGS_PER_HOUR) return { error: "too_many" };

  await prisma.walletPairing.updateMany({
    where: { userId: input.userId, usedAt: null, kind: kindOf(input.target), companyId: companyOf(input.target) },
    data: { usedAt: now },
  });

  const row = await prisma.walletPairing.create({
    data: {
      userId: input.userId,
      kind: kindOf(input.target),
      companyId: companyOf(input.target),
      code: newPairingCode(),
      expiresAt: new Date(now.getTime() + PAIRING_TTL_MS),
    },
    select: { code: true, expiresAt: true, createdAt: true },
  });
  return row;
}

export type PairingWithOwner = {
  id: string;
  code: string;
  kind: string;
  userId: string;
  companyId: string | null;
  createdAt: Date;
  expiresAt: Date;
  usedAt: Date | null;
  linkId: string | null;
  outcome: string | null;
  username: string | null;
  companyName: string | null;
};

/** Строка кода вместе с тем, что о ней надо сказать кошельку: кому и куда подключаем. */
export async function readPairingByCode(code: string): Promise<PairingWithOwner | null> {
  const row = await prisma.walletPairing.findUnique({
    where: { code },
    select: {
      id: true, code: true, kind: true, userId: true, companyId: true,
      createdAt: true, expiresAt: true, usedAt: true, linkId: true, outcome: true,
      user: { select: { username: true } },
      company: { select: { displayName: true, legalName: true } },
    },
  });
  if (!row) return null;
  return {
    id: row.id, code: row.code, kind: row.kind, userId: row.userId, companyId: row.companyId,
    createdAt: row.createdAt, expiresAt: row.expiresAt, usedAt: row.usedAt,
    linkId: row.linkId, outcome: row.outcome,
    username: row.user?.username ?? null,
    companyName: row.company ? (row.company.displayName ?? row.company.legalName) : null,
  };
}

/**
 * Погасить код и записать исход. Условный `updateMany` по `usedAt: null` — два
 * одновременных сканирования иначе подключили бы ссылку дважды (приём BI).
 */
export async function consumePairing(
  id: string,
  input: { linkId: string; outcome: string; now?: Date },
): Promise<boolean> {
  const done = await prisma.walletPairing.updateMany({
    where: { id, usedAt: null },
    data: { usedAt: input.now ?? new Date(), linkId: input.linkId, outcome: input.outcome },
  });
  return done.count === 1;
}

/** Последний код этой цели — его показывает экран и по нему же идёт опрос. */
export async function latestPairing(userId: string, target: PairingTarget) {
  return prisma.walletPairing.findFirst({
    where: { userId, kind: kindOf(target), companyId: companyOf(target) },
    orderBy: { createdAt: "desc" },
    select: { code: true, createdAt: true, expiresAt: true, usedAt: true, linkId: true, outcome: true },
  });
}
