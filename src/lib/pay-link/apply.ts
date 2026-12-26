/**
 * Запись ссылки оплаты: единственное место решения и применения (слайс ID).
 *
 * До этого слайса правило жило в двух серверных действиях — личном (IA) и предприятия
 * (CP), — и приёмник QR стал бы **третьей** копией: те же проверки, то же расписание
 * отложенной смены, те же вести владельцу. Вторая реализация расходится с первой первой
 * же правкой (правило BI; прецеденты `applyDeltas` BI, `applyFields` EE, `offer-write` EN,
 * `writeSale` HI). Поэтому решает и пишет этот модуль, а двери — экшены и маршрут —
 * только опознают человека и приносят факты.
 *
 * Чего модуль **не** делает: не гасит одноразовые коды (у каждой двери свой: `PersonalPayCode`,
 * `CompanyPayLinkCode`, `WalletPairing`) и не ходит в службу — это делает дверь.
 */
import { prisma } from "@/lib/prisma";
import type { PayLinkInfo } from "@/lib/pay-link/service";
import type { ActorFacts } from "@/lib/pay-link/store";
import type { PairingTarget } from "@/lib/pay-link/pairing";
import { planPayLinkChange } from "@/lib/pay-link/rules";
import { planPersonalPayLink } from "@/lib/pay-link/personal";
import { readChannels } from "@/lib/pay-link/channels";
import { isLinkTakenError, linkTakenElsewhere } from "@/lib/pay-link/taken";
import {
  notifyOwners,
  readPayLinkState,
  schedulePayLink,
  writePayLink,
} from "@/lib/pay-link/store";
import type { FactorFacts } from "@/lib/pay-link/factor";
import { hasPendingPayoutChange, requestPayoutChange } from "@/lib/pay-link/payout-change";
import type { PayoutReason } from "@/lib/pay-link/payout-change-rules";
import {
  notifyPersonalLinkChanged,
  readPersonalPayState,
  savePersonalLink,
} from "@/lib/pay-link/personal";

export type ApplyInput = {
  target: PairingTarget;
  /** Чьё решение: владелец ссылки у личной дороги, владелец предприятия у второй. */
  userId: string;
  linkId: string;
  info: PayLinkInfo;
  /** Совпал ли код привязки ссылки с кодом двери. Чей это код, решает дверь. */
  codeOk: boolean;
  /** Когда в этом пути подтверждали личность: сеанс у экшена, выдача кода у QR. */
  freshLoginAt: Date | null;
  actor: ActorFacts;
  /** Второй фактор того, кто решает (слайс IZ). Его приносит дверь — у неё сеанс. */
  factor: FactorFacts;
  /** Почему меняют кошелёк — нужно, только если правило отправит просьбу на проверку. */
  reason?: PayoutReason;
  now?: Date;
};

export type ApplyResult =
  /**
   * `install` — ставим первую ссылку, `same` — ссылка того же магазина, `replace` — другой
   * магазин. Три слова, а не два: личная дорога меняет ссылку сразу, и назвать такую смену
   * «тем же магазином» значило бы сказать неправду в ответе кошельку и в журнале (AI).
   */
  | { ok: true; applied: true; kind: "install" | "same" | "replace" }
  | { ok: true; applied: false; effectiveAt: Date }
  /** Другой магазин — просьба ушла на проверку комплаенса (слайс IZ). */
  | { ok: true; applied: false; review: true; changeId: string; cooldownUntil: Date }
  | { ok: false; reason: string };

/** Личная ссылка: установка и смена идут сразу — кошелёк и получатель денег одни. */
async function applyPersonal(input: ApplyInput): Promise<ApplyResult> {
  const now = input.now ?? new Date();
  const [state, takenElsewhere, pendingChange] = await Promise.all([
    readPersonalPayState(input.userId),
    linkTakenElsewhere(input.linkId, { kind: "personal", userId: input.userId }),
    hasPendingPayoutChange({ kind: "personal" }, input.userId),
  ]);
  const plan = planPersonalPayLink({
    current: state.link ? { linkId: state.link.linkId, merchantId: state.link.merchantId } : null,
    next: { linkId: input.linkId, merchantId: input.info.merchantId },
    now,
    freshLoginAt: input.freshLoginAt,
    codeOk: input.codeOk,
    takenElsewhere,
    factor: input.factor,
    pendingChange,
  });
  if (plan.kind === "deny") return { ok: false, reason: plan.reason };

  if (plan.kind === "review") {
    if (!input.reason) return { ok: false, reason: "reason_required" };
    const req = await requestPayoutChange({
      target: { kind: "personal" },
      userId: input.userId,
      current: { linkId: state.link!.linkId, merchantId: state.link!.merchantId, merchantName: state.link!.merchantName },
      linkId: input.linkId,
      info: input.info,
      reason: input.reason,
      actor: input.actor,
      now,
    });
    return { ok: true, applied: false, review: true, changeId: req.id, cooldownUntil: req.cooldownUntil };
  }

  try {
    await savePersonalLink(input.userId, input.linkId, input.info);
  } catch (err) {
    if (isLinkTakenError(err)) return { ok: false, reason: "link_taken" };
    throw err;
  }
  await notifyPersonalLinkChanged(input.userId, plan.kind, input.info.merchant);
  return { ok: true, applied: true, kind: plan.kind };
}

/** Ссылка предприятия: чужой магазин — через сутки, и всё это время работает прежняя. */
async function applyCompany(input: ApplyInput, companyId: string): Promise<ApplyResult> {
  const now = input.now ?? new Date();
  const target = { kind: "company", companyId } as const;
  const [state, user, channels, takenElsewhere, pendingChange] = await Promise.all([
    readPayLinkState(companyId),
    prisma.user.findUnique({ where: { id: input.userId }, select: { contactChangedAt: true } }),
    readChannels(input.userId),
    linkTakenElsewhere(input.linkId, { kind: "company", companyId }),
    hasPendingPayoutChange(target, input.userId),
  ]);
  const plan = planPayLinkChange({
    current: state.link ? { linkId: state.link.linkId, merchantId: state.link.merchantId } : null,
    next: { linkId: input.linkId, merchantId: input.info.merchantId },
    now,
    freshLoginAt: input.freshLoginAt,
    contactChangedAt: user?.contactChangedAt ?? null,
    hasTelegram: channels.chatId !== null,
    hasEmail: channels.email !== null,
    codeOk: input.codeOk,
    takenElsewhere,
    factor: input.factor,
    pendingChange,
  });
  if (plan.kind === "deny") return { ok: false, reason: plan.reason };

  if (plan.kind === "review") {
    if (!input.reason) return { ok: false, reason: "reason_required" };
    const req = await requestPayoutChange({
      target,
      userId: input.userId,
      current: { linkId: state.link!.linkId, merchantId: state.link!.merchantId, merchantName: state.link!.merchantName },
      linkId: input.linkId,
      info: input.info,
      reason: input.reason,
      actor: input.actor,
      now,
    });
    return { ok: true, applied: false, review: true, changeId: req.id, cooldownUntil: req.cooldownUntil };
  }

  if (plan.kind === "delayed") {
    await schedulePayLink({
      companyId,
      linkId: input.linkId,
      info: input.info,
      effectiveAt: plan.effectiveAt,
      actor: input.actor,
      before: {
        linkId: state.link!.linkId,
        merchantId: state.link!.merchantId,
        merchantName: state.link!.merchantName,
      },
    });
    return { ok: true, applied: false, effectiveAt: plan.effectiveAt };
  }

  try {
    await writePayLink({
      companyId,
      linkId: input.linkId,
      info: input.info,
      actor: input.actor,
      before: state.link ? { linkId: state.link.linkId, merchantId: state.link.merchantId } : null,
      now,
    });
  } catch (err) {
    if (isLinkTakenError(err)) return { ok: false, reason: "link_taken" };
    throw err;
  }
  await notifyOwners(companyId, plan.kind === "install" ? "installed" : "sameMerchant", {
    merchant: input.info.merchant,
    merchantId: input.info.merchantId,
  });
  return { ok: true, applied: true, kind: plan.kind === "install" ? "install" : "same" };
}

/** Единственная дверь записи. Цель решает, по каким правилам идёт решение. */
export async function applyPayLink(input: ApplyInput): Promise<ApplyResult> {
  return input.target.kind === "personal"
    ? applyPersonal(input)
    : applyCompany(input, input.target.companyId);
}
