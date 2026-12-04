"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { logCompanyAction } from "@/lib/company-team/journal";
import { rawMessage } from "@/lib/messages-raw";
import { pickLocale } from "@/lib/locales";
import {
  activationPrefix,
  generateActivationCode,
  hashActivationCode,
  normalizeActivationCode,
} from "@/lib/passes/code";
import { issuePassesTx } from "@/lib/passes/issue";
import { notifyPassIssued, notifyPassVisit } from "@/lib/passes/notify";
import { countIssuedToday } from "@/lib/passes/read";
import {
  MAX_HOLDER_ACTIVE,
  MIN_REASON,
  activationAllowed,
  activationExpiry,
  cancelAllowed,
  expiryFromActivation,
  markAllowed,
  validateIssue,
  visitsLeft,
  type IssueInput,
} from "@/lib/passes/rules";

/**
 * Абонемент (слайс DJ, ТЗ WPP 4 и 11).
 *
 * Калитка спрашивается **в самом действии**, а не только на экране: серверное действие
 * вызывается прямым запросом (дыра, которую живой прогон BA нашёл у `startMfaEnrollment`).
 * Право — `classes` (DI): абонемент на занятия это та же операционная работа, что
 * расписание, и пятнадцатого раздела прав мы не заводим (правило BE).
 */
type Fail<R extends string> = { ok: false; reason: R | "unauth" | "forbidden" | "not_found" };

async function viewer(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

async function passGate(companyId: string) {
  const userId = await viewer();
  if (!userId) return { userId: null, company: null as null | { id: string; name: string }, canEdit: false, canSee: false };
  const { company, permissions } = await getViewerCompanyById(companyId);
  if (!company || company.suspendedAt || company.deletedAt) {
    return { userId, company: null, canEdit: false, canSee: false };
  }
  return {
    userId,
    company: { id: company.id, name: company.displayName },
    canEdit: canEditSection(permissions, "classes"),
    canSee: canSeeSection(permissions, "classes"),
  };
}

/** Условия абонемента словами — для письма и для экрана. Считает сервер, автор один. */
async function termsText(
  locale: string,
  pass: { totalVisits: number | null; validDays: number | null },
): Promise<string> {
  const parts: string[] = [];
  parts.push(
    pass.totalVisits === null
      ? await rawMessage(locale, "notify.passes.terms.unlimited", {})
      : await rawMessage(locale, "notify.passes.terms.visits", { count: String(pass.totalVisits) }),
  );
  if (pass.validDays !== null) {
    parts.push(await rawMessage(locale, "notify.passes.terms.days", { count: String(pass.validDays) }));
  }
  return parts.join(" · ");
}

export type IssueReasonOut =
  | "offer_not_found"
  | "not_a_pass"
  | "visits_invalid"
  | "valid_days_invalid"
  | "email_invalid"
  | "count_invalid"
  | "name_too_long"
  | "daily_limit";

/**
 * Выпуск рукой продавца: продали по бумаге, подарили, компенсировали. Касса CK выпускает
 * абонемент **сама** в транзакции продажи — у кассира нет второго нажатия, которое можно
 * забыть; это и есть «более автоматизировано» из просьбы владельца.
 */
export async function issuePasses(
  companyId: string,
  productId: string,
  locale: string,
  input: IssueInput,
): Promise<{ ok: true; codes: { number: number; code: string }[]; emailed: boolean } | Fail<IssueReasonOut>> {
  const gate = await passGate(companyId);
  if (!gate.userId) return { ok: false, reason: "unauth" };
  if (!gate.company || !gate.canEdit) return { ok: false, reason: "forbidden" };

  const offer = await prisma.productOffer.findFirst({
    where: { companyId, productId },
    select: {
      id: true,
      passVisits: true,
      passValidDays: true,
      passAppliesToProductId: true,
      product: { select: { id: true, name: true, slug: true, kind: true } },
    },
  });
  if (!offer) return { ok: false, reason: "offer_not_found" };
  // Абонемент выпускается только у позиции типа «абонемент»: выпусти его у товара — и
  // покупатель получил бы карточку с посещениями к пачке чая.
  if (offer.product.kind !== "PASS") return { ok: false, reason: "not_a_pass" };

  const issuedToday = await countIssuedToday(companyId);
  // Умолчания формы — условия предложения; продавец вправе выписать особый абонемент.
  const v = validateIssue(
    {
      ...input,
      visits: input.visits.trim() || (offer.passVisits === null ? "" : String(offer.passVisits)),
      validDays: input.validDays.trim() || (offer.passValidDays === null ? "" : String(offer.passValidDays)),
    },
    { issuedToday },
  );
  if (!v.ok) return { ok: false, reason: v.reason };

  const issued = await prisma.$transaction((tx) =>
    issuePassesTx(
      tx,
      {
        companyId,
        productId: offer.product.id,
        offerId: offer.id,
        totalVisits: v.value.totalVisits,
        validDays: v.value.validDays,
        appliesToProductId: offer.passAppliesToProductId,
        issuedToName: v.value.name,
        issuedToEmail: v.value.email,
        saleId: null,
        issuedById: gate.userId,
      },
      v.value.count,
    ),
  );

  let emailed = false;
  if (v.value.email) {
    const terms = await termsText(pickLocale(locale), {
      totalVisits: v.value.totalVisits,
      validDays: v.value.validDays,
    });
    for (const pass of issued) {
      const sent = await notifyPassIssued({
        email: v.value.email,
        locale,
        code: pass.code,
        companyName: gate.company.name,
        productName: offer.product.name,
        terms,
        activationExpiresAt: activationExpiry(),
      });
      emailed = emailed || sent.ok;
    }
  }

  await logCompanyAction({
    companyId,
    actorUserId: gate.userId,
    action: "PASS_ISSUED",
    subject: offer.product.name,
    meta: { count: v.value.count, emailed, numbers: issued.map((p) => p.number) },
  });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/passes`, "page");
  return { ok: true, codes: issued.map((p) => ({ number: p.number, code: p.code })), emailed };
}

/**
 * Повторная отправка письма выдаёт **новый** код и гасит прежний (прецедент сброса
 * пароля: новая просьба гасит прежние ссылки). Иначе два живых кода на один абонемент —
 * это два предъявителя там, где должен быть один.
 */
export async function reissuePassCode(
  companyId: string,
  passId: string,
  locale: string,
  email: string,
): Promise<{ ok: true; code: string; emailed: boolean } | Fail<"already_activated" | "cancelled" | "email_invalid">> {
  const gate = await passGate(companyId);
  if (!gate.userId) return { ok: false, reason: "unauth" };
  if (!gate.company || !gate.canEdit) return { ok: false, reason: "forbidden" };

  const pass = await prisma.pass.findFirst({
    where: { id: passId, companyId },
    select: {
      id: true,
      status: true,
      totalVisits: true,
      validDays: true,
      issuedToEmail: true,
      product: { select: { name: true } },
    },
  });
  if (!pass) return { ok: false, reason: "not_found" };
  if (pass.status === "CANCELLED") return { ok: false, reason: "cancelled" };
  // Активированный абонемент кодом больше не открывается: он уже у человека в кабинете.
  if (pass.status === "ACTIVE") return { ok: false, reason: "already_activated" };

  const to = email.trim() || pass.issuedToEmail || "";
  const v = validateIssue(
    { visits: "", validDays: "", email: to, name: "", count: "1" },
    { issuedToday: 0 },
  );
  if (!v.ok || !v.value.email) return { ok: false, reason: "email_invalid" };

  const code = generateActivationCode();
  await prisma.pass.update({
    where: { id: pass.id },
    data: {
      activationHash: hashActivationCode(code),
      activationPrefix: activationPrefix(code),
      activationExpiresAt: activationExpiry(),
      issuedToEmail: v.value.email,
    },
  });

  const terms = await termsText(pickLocale(locale), pass);
  const sent = await notifyPassIssued({
    email: v.value.email,
    locale,
    code,
    companyName: gate.company.name,
    productName: pass.product.name,
    terms,
    activationExpiresAt: activationExpiry(),
  });

  await logCompanyAction({
    companyId,
    actorUserId: gate.userId,
    action: "PASS_CODE_REISSUED",
    subject: pass.product.name,
    meta: { emailed: sent.ok, to: v.value.email },
  });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/passes`, "page");
  return { ok: true, code, emailed: sent.ok };
}

/**
 * Активация покупателем. Требует входа: абонемент некуда положить, а на карточке неоткуда
 * взять имя владельца — «тот, кто им владеет» это имя активировавшего (просьба владельца).
 */
export async function activatePass(
  code: string,
): Promise<
  { ok: true; passId: string } | { ok: false; reason: "unauth" | "code_invalid" | "not_found" | "already_activated" | "cancelled" | "activation_expired" | "too_many" }
> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const normalized = normalizeActivationCode(code);
  if (!normalized) return { ok: false, reason: "code_invalid" };

  const pass = await prisma.pass.findUnique({
    where: { activationHash: hashActivationCode(normalized) },
    select: {
      id: true,
      status: true,
      totalVisits: true,
      usedVisits: true,
      validDays: true,
      expiresAt: true,
      activationExpiresAt: true,
      companyId: true,
      product: { select: { slug: true } },
    },
  });
  if (!pass) return { ok: false, reason: "not_found" };

  const holderActive = await prisma.pass.count({
    where: { holderUserId: userId, status: "ACTIVE" },
  });
  const allowed = activationAllowed(pass, { now: new Date(), holderActive });
  if (!allowed.ok) return { ok: false, reason: allowed.reason };

  const now = new Date();
  // Условным `updateMany` по прежнему статусу: два одновременных перехода по одному коду
  // не отдадут абонемент двум людям (приём приглашения в команду и сброса пароля).
  const taken = await prisma.pass.updateMany({
    where: { id: pass.id, status: "ISSUED" },
    data: {
      status: "ACTIVE",
      holderUserId: userId,
      activatedAt: now,
      expiresAt: expiryFromActivation(pass.validDays, now),
    },
  });
  if (taken.count === 0) return { ok: false, reason: "already_activated" };

  await logCompanyAction({
    companyId: pass.companyId,
    actorUserId: userId,
    action: "PASS_ACTIVATED",
    subject: pass.product.slug,
  });
  revalidatePath("/[locale]/cabinet/passes", "page");
  revalidatePath(`/[locale]/cabinet/companies/${pass.companyId}/passes`, "page");
  return { ok: true, passId: pass.id };
}

export type MarkReasonOut = "not_active" | "expired" | "used_up" | "cancelled" | "not_activated" | "too_soon" | "wrong_product";

/**
 * Списание посещения сотрудником — путь «сканировал QR у входа». Второй путь, запись на
 * занятие, живёт в `bookClassSlot`: число одно (`usedVisits` плюс строки `PassVisit`), и
 * оба пути ведут к нему.
 */
export async function markPassVisit(input: {
  passId: string;
  note?: string;
}): Promise<{ ok: true; usedVisits: number; left: number | null } | Fail<MarkReasonOut>> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const pass = await prisma.pass.findUnique({
    where: { id: input.passId },
    select: {
      id: true,
      companyId: true,
      status: true,
      totalVisits: true,
      usedVisits: true,
      expiresAt: true,
      activationExpiresAt: true,
      appliesToProductId: true,
      holderUserId: true,
      product: { select: { name: true } },
      company: { select: { displayName: true } },
    },
  });
  if (!pass) return { ok: false, reason: "not_found" };

  const gate = await passGate(pass.companyId);
  if (!gate.company || !gate.canEdit) return { ok: false, reason: "forbidden" };

  const last = await prisma.passVisit.findFirst({
    where: { passId: pass.id, revertedAt: null },
    orderBy: { at: "desc" },
    select: { at: true },
  });
  const now = new Date();
  const allowed = markAllowed(pass, {
    now,
    lastVisitAt: last?.at ?? null,
    productId: null,
    appliesToProductId: pass.appliesToProductId,
  });
  if (!allowed.ok) return { ok: false, reason: allowed.reason };

  let applied: { usedVisits: number; totalVisits: number | null };
  try {
    applied = await prisma.$transaction(async (tx) => {
      const updated = await tx.pass.update({
        where: { id: pass.id },
        data: { usedVisits: { increment: 1 } },
        select: { usedVisits: true, totalVisits: true, status: true, expiresAt: true },
      });
      // Проверка после применения: `UPDATE … increment` строку блокирует, поэтому два
      // одновременных нажатия на последнее посещение не пройдут оба (приём BC/DI).
      if (
        updated.status !== "ACTIVE" ||
        (updated.totalVisits !== null && updated.usedVisits > updated.totalVisits) ||
        (updated.expiresAt && updated.expiresAt.getTime() <= now.getTime())
      ) {
        throw new Error("used_up");
      }
      await tx.passVisit.create({
        data: {
          passId: pass.id,
          at: now,
          markedById: userId,
          note: (input.note ?? "").trim().slice(0, 200) || null,
        },
      });
      return { usedVisits: updated.usedVisits, totalVisits: updated.totalVisits };
    });
  } catch (e) {
    if (e instanceof Error && e.message === "used_up") return { ok: false, reason: "used_up" };
    throw e;
  }

  const left = visitsLeft(applied);
  if (pass.holderUserId) {
    await notifyPassVisit({
      holderUserId: pass.holderUserId,
      companyName: pass.company.displayName,
      productName: pass.product.name,
      left,
      passId: pass.id,
    });
  }
  await logCompanyAction({
    companyId: pass.companyId,
    actorUserId: userId,
    action: "PASS_VISIT_MARKED",
    subject: pass.product.name,
    meta: { used: applied.usedVisits, left },
  });
  revalidatePath(`/[locale]/cabinet/companies/${pass.companyId}/passes`, "page");
  revalidatePath("/[locale]/cabinet/passes", "page");
  return { ok: true, usedVisits: applied.usedVisits, left };
}

/**
 * Отмена посещения — встречная пометка с причиной, а не удаление строки: журналы проекта
 * неизменяемы (правила CK и BC). Посещение возвращается в остаток.
 */
export async function revertPassVisit(input: {
  visitId: string;
  reason: string;
}): Promise<{ ok: true } | Fail<"reason_required" | "already_reverted">> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };

  const visit = await prisma.passVisit.findUnique({
    where: { id: input.visitId },
    select: { id: true, revertedAt: true, pass: { select: { id: true, companyId: true, usedVisits: true, product: { select: { name: true } } } } },
  });
  if (!visit) return { ok: false, reason: "not_found" };
  const gate = await passGate(visit.pass.companyId);
  if (!gate.company || !gate.canEdit) return { ok: false, reason: "forbidden" };
  if (visit.revertedAt) return { ok: false, reason: "already_reverted" };
  const reason = input.reason.trim();
  if (reason.length < MIN_REASON) return { ok: false, reason: "reason_required" };

  await prisma.$transaction(async (tx) => {
    const marked = await tx.passVisit.updateMany({
      where: { id: visit.id, revertedAt: null },
      data: { revertedAt: new Date(), revertReason: reason.slice(0, 200) },
    });
    // Условный `updateMany`: два одновременных возврата не вернули бы два посещения.
    if (marked.count === 0) return;
    await tx.pass.update({
      where: { id: visit.pass.id },
      data: { usedVisits: { decrement: 1 } },
    });
  });

  await logCompanyAction({
    companyId: visit.pass.companyId,
    actorUserId: userId,
    action: "PASS_VISIT_REVERTED",
    subject: visit.pass.product.name,
    meta: { reason },
  });
  revalidatePath(`/[locale]/cabinet/companies/${visit.pass.companyId}/passes`, "page");
  revalidatePath("/[locale]/cabinet/passes", "page");
  return { ok: true };
}

/** Отмена абонемента продавцом. Причину видит покупатель (прецедент отмены чека CK). */
export async function cancelPass(input: {
  companyId: string;
  passId: string;
  reason: string;
}): Promise<{ ok: true } | Fail<"already_cancelled" | "reason_required">> {
  const gate = await passGate(input.companyId);
  if (!gate.userId) return { ok: false, reason: "unauth" };
  if (!gate.company || !gate.canEdit) return { ok: false, reason: "forbidden" };

  const pass = await prisma.pass.findFirst({
    where: { id: input.passId, companyId: input.companyId },
    select: { id: true, status: true, number: true, product: { select: { name: true } } },
  });
  if (!pass) return { ok: false, reason: "not_found" };
  const allowed = cancelAllowed(pass, input.reason);
  if (!allowed.ok) return { ok: false, reason: allowed.reason };

  await prisma.pass.update({
    where: { id: pass.id },
    data: {
      status: "CANCELLED",
      cancelReason: input.reason.trim().slice(0, 500),
      cancelledAt: new Date(),
    },
  });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: gate.userId,
    action: "PASS_CANCELLED",
    subject: `#${pass.number} ${pass.product.name}`,
    meta: { reason: input.reason.trim() },
  });
  revalidatePath(`/[locale]/cabinet/companies/${input.companyId}/passes`, "page");
  revalidatePath("/[locale]/cabinet/passes", "page");
  return { ok: true };
}

