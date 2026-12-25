"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { editorCompany } from "@/lib/products/editor-company";
import { logCompanyAction } from "@/lib/company-team/journal";
import { saleRightsFor } from "@/lib/sales/rules";
import {
  cancelCertAllowed,
  certExpiry,
  redeemPlan,
  validateCertIssue,
  type CertIssueInput,
} from "@/lib/certificates/rules";
import {
  certificatePrefix,
  generateCertificateCode,
  hashCertificateCode,
  normalizeCertificateCode,
} from "@/lib/certificates/code";
import { findCompanyCertificateByCode } from "@/lib/certificates/read";
import { notifyCertificateIssued } from "@/lib/certificates/notify";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/**
 * Выпустить сертификат (слайс IU). Право — касса (`sales: EDIT`): продажа сертификата это
 * работа кассира, и своего раздела прав не заводим (правило BE). Код показывается
 * **один раз** — здесь и в письме; дальше в базе только его sha256.
 */
export async function issueCertificate(companyId: string, locale: string, input: CertIssueInput & { payNote?: string | null }) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!saleRightsFor(gate).sell) return fail("forbidden");

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const issuedToday = await prisma.giftCertificate.count({ where: { companyId, createdAt: { gte: startOfDay } } });
  const parsed = validateCertIssue(input, { issuedToday });
  if (!parsed.ok) return fail(parsed.reason);
  const v = parsed.value;

  const now = new Date();
  const expiresAt = certExpiry(now, v.months);
  const code = generateCertificateCode();
  const created = await prisma.$transaction(async (tx) => {
    const company = await tx.company.update({
      where: { id: companyId },
      data: { certSeq: { increment: 1 } },
      select: { certSeq: true },
    });
    return tx.giftCertificate.create({
      data: {
        companyId,
        number: company.certSeq,
        currency: v.currency,
        amount: new Prisma.Decimal(v.amount),
        balance: new Prisma.Decimal(v.amount),
        expiresAt,
        codeHash: hashCertificateCode(code),
        codePrefix: certificatePrefix(code),
        issuedToName: v.name,
        issuedToEmail: v.email,
        payment: v.payment,
        payNote: input.payNote?.trim().slice(0, 500) || null,
        issuedById: userId,
      },
      select: { id: true, number: true },
    });
  });

  let emailed = false;
  if (v.email) {
    const sent = await notifyCertificateIssued({
      email: v.email,
      locale,
      code,
      companyName: gate!.displayName ?? "",
      amount: v.amount,
      currency: v.currency,
      expiresAt,
    });
    emailed = sent.ok;
  }
  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "CERTIFICATE_ISSUED",
    subject: `#${created.number}`,
    meta: { amount: v.amount, currency: v.currency, emailed },
  });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/certificates`, "page");
  return { ok: true as const, number: created.number, code, emailed, expiresAt: expiresAt.toISOString() };
}

/**
 * Отменить сертификат — продавец вернул остаток вне платформы (или выпуск был ошибкой).
 * Строка остаётся с причиной и остатком на миг отмены: по нему бухгалтерия гасит
 * обязательство (HJ).
 */
export async function cancelCertificate(companyId: string, certificateId: string, reason: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!saleRightsFor(gate).sell) return fail("forbidden");

  const cert = await prisma.giftCertificate.findFirst({
    where: { id: certificateId, companyId },
    select: { id: true, number: true, status: true, balance: true, currency: true },
  });
  if (!cert) return fail("not_found");
  const note = (reason ?? "").trim();
  const allowed = cancelCertAllowed({ status: cert.status, reason: note });
  if (!allowed.ok) return fail(allowed.reason);

  const claimed = await prisma.giftCertificate.updateMany({
    where: { id: cert.id, status: "ACTIVE" },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      cancelReason: note.slice(0, 500),
      cancelledById: userId,
      cancelledBalance: cert.balance,
    },
  });
  if (claimed.count === 0) return fail("already_cancelled");
  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "CERTIFICATE_CANCELLED",
    subject: `#${cert.number}`,
    meta: { reason: note, balance: Number(cert.balance), currency: cert.currency },
  });
  revalidatePath(`/[locale]/cabinet/companies/${companyId}/certificates`, "page");
  return { ok: true as const };
}

/**
 * Касса проверяет код до записи чека: сколько спишется и сколько останется доплатить.
 * Решающей проверка быть не может — её повторяет запись чека внутри транзакции.
 */
export async function checkCertificateAtTill(companyId: string, rawCode: string, total: number, currency: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(companyId, userId);
  if (!saleRightsFor(gate).sell) return fail("forbidden");
  if (!normalizeCertificateCode(rawCode)) return fail("certificate_code_invalid");
  const cert = await findCompanyCertificateByCode(companyId, rawCode);
  const plan = redeemPlan(cert, { total, currency }, new Date());
  if (!plan.ok) return fail(plan.reason);
  return {
    ok: true as const,
    number: cert!.number,
    balance: cert!.balance,
    currency: cert!.currency,
    amount: plan.amount,
    rest: plan.rest,
  };
}

/**
 * Владелец добавляет сертификат в свой кабинет кодом. Код — предъявитель, кабинет только
 * показывает остаток и историю; уже добавленный другим не переходит — гонку снимает
 * условный `updateMany` по `holderUserId: null`.
 */
export async function addCertificateByCode(rawCode: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const code = normalizeCertificateCode(rawCode);
  if (!code) return fail("certificate_code_invalid");
  const cert = await prisma.giftCertificate.findUnique({
    where: { codeHash: hashCertificateCode(code) },
    select: { id: true, holderUserId: true },
  });
  if (!cert) return fail("certificate_unknown");
  if (cert.holderUserId === userId) return fail("already_yours");
  if (cert.holderUserId) return fail("already_held");
  const claimed = await prisma.giftCertificate.updateMany({
    where: { id: cert.id, holderUserId: null },
    data: { holderUserId: userId, heldAt: new Date() },
  });
  if (claimed.count === 0) return fail("already_held");
  revalidatePath("/[locale]/cabinet/certificates", "page");
  return { ok: true as const };
}
