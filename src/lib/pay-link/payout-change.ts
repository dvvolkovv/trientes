/**
 * Смена кошелька через проверку (слайс IZ) — запись, отмена и решение.
 *
 * Дверей к самой ссылке по-прежнему одна (`applyPayLink`): она решает, что просьба
 * другого магазина ложится сюда, а не в карточку. Решение принимает проверяющий в деле
 * `PAYOUT_CHANGE`; применяет его этот модуль той же записью, что обычная установка
 * (`savePersonalLink`, `writePayLink`) — второго способа поставить ссылку не заводим (BI).
 */
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { ensureCase } from "@/lib/cases/ensure";
import { appendCaseEvent } from "@/lib/cases/journal";
import { isOpen } from "@/lib/cases/types";
import { fetchPayLink, type PayLinkInfo } from "@/lib/pay-link/service";
import { readChannels } from "@/lib/pay-link/channels";
import { notifyOwners, sendMessage, writePayLink, logPayChange, type ActorFacts } from "@/lib/pay-link/store";
import { personalPayPageUrl, savePersonalLink } from "@/lib/pay-link/personal";
import { isLinkTakenError, linkTakenElsewhere } from "@/lib/pay-link/taken";
import { bindMatches } from "@/lib/pay-link/code";
import { PAYOUT_COOLDOWN_MS, payoutRisk, type PayoutReason } from "@/lib/pay-link/payout-change-rules";
import type { PairingTarget } from "@/lib/pay-link/pairing";

const SITE = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

export type PendingPayoutChange = {
  id: string;
  merchantName: string;
  linkId: string;
  fromMerchantName: string;
  reason: string;
  risk: string;
  cooldownUntil: Date;
  createdAt: Date;
};

const PENDING_SELECT = {
  id: true,
  merchantName: true,
  linkId: true,
  fromMerchantName: true,
  reason: true,
  risk: true,
  cooldownUntil: true,
  createdAt: true,
} as const;

function targetWhere(target: PairingTarget, userId: string): Prisma.PayoutChangeWhereInput {
  return target.kind === "personal"
    ? { target: "PERSONAL", userId }
    : { target: "COMPANY", companyId: target.companyId };
}

/** Ждущая просьба этой цели; `null` — нет. */
export async function readPendingPayoutChange(
  target: PairingTarget,
  userId: string,
): Promise<PendingPayoutChange | null> {
  return prisma.payoutChange.findFirst({
    where: { ...targetWhere(target, userId), status: "PENDING" },
    orderBy: { createdAt: "desc" },
    select: PENDING_SELECT,
  });
}

export async function hasPendingPayoutChange(target: PairingTarget, userId: string): Promise<boolean> {
  return (await readPendingPayoutChange(target, userId)) !== null;
}

/** Последняя решённая просьба — чтобы владелец прочёл исход и причину отказа. */
export async function readLastDecidedPayoutChange(target: PairingTarget, userId: string) {
  return prisma.payoutChange.findFirst({
    where: { ...targetWhere(target, userId), status: { in: ["APPROVED", "REJECTED", "CANCELLED"] } },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true, merchantName: true, decisionNote: true, decidedAt: true, cancelledAt: true },
  });
}

function pageUrl(target: PairingTarget, locale: string): string {
  return target.kind === "personal"
    ? personalPayPageUrl(locale)
    : `${SITE}/${locale}/cabinet/companies/${target.companyId}/payments`;
}

/** Весть о просьбе: личному — ему, у предприятия — всем владельцам. Мимо тихих часов. */
async function notifyAbout(
  target: PairingTarget,
  userId: string,
  key: string,
  vars: Record<string, string>,
): Promise<void> {
  try {
    if (target.kind === "company") {
      await notifyOwners(target.companyId, key, vars);
      return;
    }
    const channels = await readChannels(userId);
    if (channels.chatId === null && channels.email === null) return;
    await sendMessage(channels, key, { ...vars, link: pageUrl(target, channels.locale) });
  } catch (err) {
    console.error("payout_change_notify_failed", key, err);
  }
}

export async function requestPayoutChange(input: {
  target: PairingTarget;
  userId: string;
  current: { linkId: string; merchantId: string; merchantName: string };
  linkId: string;
  info: PayLinkInfo;
  reason: PayoutReason;
  actor: ActorFacts;
  now?: Date;
}): Promise<{ id: string; cooldownUntil: Date }> {
  const now = input.now ?? new Date();
  const [user, mfa, recovery] = await Promise.all([
    prisma.user.findUnique({ where: { id: input.userId }, select: { contactChangedAt: true, username: true } }),
    prisma.staffMfa.findUnique({ where: { userId: input.userId }, select: { confirmedAt: true } }),
    prisma.staffMfaRecoveryCode.findFirst({
      where: { userId: input.userId, usedAt: { not: null } },
      orderBy: { usedAt: "desc" },
      select: { usedAt: true },
    }),
  ]);
  const risk = payoutRisk(
    {
      contactChangedAt: user?.contactChangedAt ?? null,
      recoveryUsedAt: recovery?.usedAt ?? null,
      factorSince: mfa?.confirmedAt ?? null,
    },
    now,
  );
  const cooldownUntil = new Date(now.getTime() + PAYOUT_COOLDOWN_MS);
  const row = await prisma.payoutChange.create({
    data: {
      target: input.target.kind === "personal" ? "PERSONAL" : "COMPANY",
      userId: input.userId,
      companyId: input.target.kind === "company" ? input.target.companyId : null,
      fromLinkId: input.current.linkId,
      fromMerchantId: input.current.merchantId,
      fromMerchantName: input.current.merchantName,
      linkId: input.linkId,
      merchantId: input.info.merchantId,
      merchantName: input.info.merchant,
      info: input.info as unknown as Prisma.InputJsonValue,
      reason: input.reason,
      cooldownUntil,
      risk: risk.level,
      riskFacts: { why: risk.why } as Prisma.InputJsonValue,
      ip: input.actor.ip,
      userAgent: input.actor.userAgent?.slice(0, 300) ?? null,
    },
    select: { id: true },
  });

  if (input.target.kind === "company") {
    await logPayChange({
      companyId: input.target.companyId,
      action: "SCHEDULED",
      before: { linkId: input.current.linkId, merchantId: input.current.merchantId },
      after: { linkId: input.linkId, merchantId: input.info.merchantId },
      note: "payout_review",
      actor: input.actor,
    });
  }

  await ensureCase({
    subjectType: "PAYOUT_CHANGE",
    subjectId: row.id,
    title: `${input.current.merchantName} → ${input.info.merchant}`,
    applicantUserId: input.userId,
    risk: risk.level === "HIGH" ? "HIGH" : "MEDIUM",
  });

  await notifyAbout(input.target, input.userId, "payoutRequested", {
    was: input.current.merchantName,
    willBe: input.info.merchant,
    when: cooldownUntil.toISOString().slice(0, 16).replace("T", " "),
  });
  return { id: row.id, cooldownUntil };
}

function targetOf(row: { target: string; companyId: string | null }): PairingTarget {
  return row.target === "COMPANY" && row.companyId
    ? { kind: "company", companyId: row.companyId }
    : { kind: "personal" };
}

async function closeCase(changeId: string, actorId: string, why: string): Promise<void> {
  const existing = await prisma.complianceCase.findUnique({
    where: { subjectType_subjectId: { subjectType: "PAYOUT_CHANGE", subjectId: changeId } },
    select: { id: true, status: true },
  });
  if (!existing || !isOpen(existing.status)) return;
  // Закрываем без решения (прецедент `withdrawKyb`, AT): проверяющий работы не делал.
  await prisma.complianceCase.update({
    where: { id: existing.id },
    data: { status: "CLOSED", decidedAt: new Date(), clockStoppedAt: null, assigneeId: null },
  });
  await appendCaseEvent({
    caseId: existing.id,
    actorId,
    actorSide: "APPLICANT",
    kind: "STATUS_CHANGED",
    payload: { from: existing.status, to: "CLOSED", why },
  });
}

/** Отмена владельцем. Кода не требует: отмена денег не уводит, а защищает их. */
export async function cancelPayoutChange(input: {
  target: PairingTarget;
  userId: string;
}): Promise<boolean> {
  const pending = await readPendingPayoutChange(input.target, input.userId);
  if (!pending) return false;
  const done = await prisma.payoutChange.updateMany({
    where: { id: pending.id, status: "PENDING" },
    data: { status: "CANCELLED", cancelledAt: new Date() },
  });
  if (done.count === 0) return false;
  await closeCase(pending.id, input.userId, "cancelled_by_owner");
  await notifyAbout(input.target, input.userId, "payoutCancelled", { willBe: pending.merchantName });
  return true;
}

export type PayoutDecision =
  | { ok: true }
  | { ok: false; reason: "not_found" | "not_pending" | "cooling_off" | "link_missing" | "link_off" | "link_later" | "merchant_changed" | "bind_lost" | "link_taken" };

/**
 * Решение проверяющего. Одобрение ещё раз спрашивает службу: ссылка за сутки могла
 * погаснуть, сменить магазин или потерять наш код — и тогда ставить её нельзя.
 */
export async function decidePayoutChange(input: {
  changeId: string;
  approve: boolean;
  reason: string;
  actor: ActorFacts;
  now?: Date;
}): Promise<PayoutDecision> {
  const now = input.now ?? new Date();
  const row = await prisma.payoutChange.findUnique({ where: { id: input.changeId } });
  if (!row) return { ok: false, reason: "not_found" };
  if (row.status !== "PENDING") return { ok: false, reason: "not_pending" };
  const target = targetOf(row);

  if (!input.approve) {
    const done = await prisma.payoutChange.updateMany({
      where: { id: row.id, status: "PENDING" },
      data: { status: "REJECTED", decidedAt: now, decisionNote: input.reason },
    });
    if (done.count === 0) return { ok: false, reason: "not_pending" };
    await notifyAbout(target, row.userId, "payoutRejected", { willBe: row.merchantName, reason: input.reason });
    return { ok: true };
  }

  if (row.cooldownUntil.getTime() > now.getTime()) return { ok: false, reason: "cooling_off" };

  const outcome = await fetchPayLink(row.linkId);
  if (outcome.kind === "missing") return { ok: false, reason: "link_missing" };
  if (outcome.kind === "off") return { ok: false, reason: "link_off" };
  if (outcome.kind === "later") return { ok: false, reason: "link_later" };
  if (outcome.info.merchantId !== row.merchantId) return { ok: false, reason: "merchant_changed" };
  const asked = row.info as unknown as PayLinkInfo;
  if (!bindMatches(outcome.info.bind, asked.bind ?? "")) return { ok: false, reason: "bind_lost" };

  const taken = await linkTakenElsewhere(
    row.linkId,
    target.kind === "personal" ? { kind: "personal", userId: row.userId } : { kind: "company", companyId: target.companyId },
  );
  if (taken) return { ok: false, reason: "link_taken" };

  const claimed = await prisma.payoutChange.updateMany({
    where: { id: row.id, status: "PENDING" },
    data: { status: "APPROVED", decidedAt: now, decisionNote: input.reason || null },
  });
  if (claimed.count === 0) return { ok: false, reason: "not_pending" };

  try {
    if (target.kind === "personal") {
      await savePersonalLink(row.userId, row.linkId, outcome.info);
    } else {
      await writePayLink({
        companyId: target.companyId,
        linkId: row.linkId,
        info: outcome.info,
        actor: input.actor,
        before: { linkId: row.fromLinkId, merchantId: row.fromMerchantId },
        now,
      });
    }
  } catch (err) {
    // Запись сорвалась — просьба возвращается ждать, а не числится одобренной впустую.
    await prisma.payoutChange.update({ where: { id: row.id }, data: { status: "PENDING", decidedAt: null } });
    if (isLinkTakenError(err)) return { ok: false, reason: "link_taken" };
    throw err;
  }
  await notifyAbout(target, row.userId, "payoutApproved", { was: row.fromMerchantName, willBe: row.merchantName });
  return { ok: true };
}
