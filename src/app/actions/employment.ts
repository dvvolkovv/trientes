"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById, canEditSection, canManageMembers } from "@/lib/business";
import { pickLocale } from "@/lib/locales";
import {
  decideTermination,
  declineContract,
  saveContractDraft,
  sendContract,
  signContractByCompany,
  signContractByPerson,
  submitTermination,
  withdrawContract,
  withdrawTermination,
  type WriteResult,
} from "@/lib/employment/write";
import type { ContractInput, TerminationInput } from "@/lib/employment/rules";

/**
 * Двери трудового договора (слайс HK).
 *
 * Кто что может: **готовит** договор носитель `hiring: EDIT` (кадровик — он и зовёт людей
 * с слайса CH), **подписывает от имени предприятия** только владелец. Договор это
 * обязательство платить деньги, то есть то же, что приём платежей (CP), ключи API (CL) и
 * политики (ES). Пятнадцатого раздела прав не заводим: `hiring` и есть кадры (правило BE).
 */

async function viewerId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

type Gate = { userId: string; companyId: string; country: string | null; locale: string };

async function companyGate(
  companyId: string,
  need: "prepare" | "owner",
): Promise<{ ok: true; gate: Gate } | { ok: false; reason: "unauth" | "forbidden" | "not_found" }> {
  const { userId, company, role, permissions } = await getViewerCompanyById(companyId);
  if (!userId) return { ok: false, reason: "unauth" };
  if (!company) return { ok: false, reason: "not_found" };
  const allowed = need === "owner" ? canManageMembers(role) : canEditSection(permissions, "hiring");
  if (!allowed) return { ok: false, reason: "forbidden" };
  // Язык документа — язык кабинета того, кто его составил (приём HC): машинного перевода
  // у договора нет, и юридически действует текст на языке оригинала.
  const author = await prisma.user.findUnique({ where: { id: userId }, select: { preferredLocale: true } });
  return {
    ok: true,
    gate: {
      userId,
      companyId: company.id,
      country: company.countryCode ?? company.country ?? null,
      locale: pickLocale(author?.preferredLocale ?? null),
    },
  };
}

export async function saveEmploymentDraft(input: {
  companyId: string;
  personIdentifier: string;
  contractId?: string | null;
  form: ContractInput;
}): Promise<WriteResult<{ contractId: string }> | { ok: false; reason: string }> {
  const gate = await companyGate(input.companyId, "prepare");
  if (!gate.ok) return { ok: false as const, reason: gate.reason };

  let personUserId: string | null = null;
  if (input.contractId) {
    const existing = await prisma.employmentContract.findFirst({
      where: { id: input.contractId, companyId: input.companyId },
      select: { userId: true },
    });
    if (!existing) return { ok: false as const, reason: "not_found" };
    personUserId = existing.userId;
  } else {
    const id = input.personIdentifier.trim().toLowerCase().replace(/^@/, "");
    const person = id.includes("@")
      ? await prisma.user.findUnique({ where: { email: id }, select: { id: true } })
      : await prisma.user.findUnique({ where: { username: id }, select: { id: true } });
    if (!person) return { ok: false as const, reason: "user_not_found" };
    personUserId = person.id;
  }

  const res = await saveContractDraft({
    companyId: gate.gate.companyId,
    companyCountry: gate.gate.country,
    language: gate.gate.locale,
    personUserId,
    actorUserId: gate.gate.userId,
    contractId: input.contractId ?? null,
    form: input.form,
  });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

export async function sendEmploymentContract(input: { companyId: string; contractId: string }) {
  const gate = await companyGate(input.companyId, "prepare");
  if (!gate.ok) return { ok: false as const, reason: gate.reason };
  const res = await sendContract({
    contractId: input.contractId,
    companyId: gate.gate.companyId,
    actorUserId: gate.gate.userId,
  });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

/** Подпись от имени предприятия — только владелец. */
export async function signEmploymentForCompany(input: { companyId: string; contractId: string }) {
  const gate = await companyGate(input.companyId, "owner");
  if (!gate.ok) return { ok: false as const, reason: gate.reason };
  const res = await signContractByCompany({
    contractId: input.contractId,
    companyId: gate.gate.companyId,
    actorUserId: gate.gate.userId,
  });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

export async function withdrawEmploymentContract(input: { companyId: string; contractId: string }) {
  const gate = await companyGate(input.companyId, "prepare");
  if (!gate.ok) return { ok: false as const, reason: gate.reason };
  const res = await withdrawContract({
    contractId: input.contractId,
    companyId: gate.gate.companyId,
    actorUserId: gate.gate.userId,
  });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

/** Подпись человека: она же заводит членство в команде. */
export async function signEmploymentContract(input: { contractId: string }) {
  const userId = await viewerId();
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  const res = await signContractByPerson({ contractId: input.contractId, userId });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

export async function declineEmploymentContract(input: { contractId: string }) {
  const userId = await viewerId();
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  const res = await declineContract({ contractId: input.contractId, userId });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

/** Заявление об увольнении от сотрудника. */
export async function submitResignation(input: { contractId: string; form: TerminationInput }) {
  const userId = await viewerId();
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  const res = await submitTermination({
    contractId: input.contractId,
    actorUserId: userId,
    initiator: "PERSON",
    form: input.form,
  });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

/** Уведомление об увольнении от предприятия — только владелец (зеркально подписи). */
export async function sendTerminationNotice(input: {
  companyId: string;
  contractId: string;
  form: TerminationInput;
}) {
  const gate = await companyGate(input.companyId, "owner");
  if (!gate.ok) return { ok: false as const, reason: gate.reason };
  const contract = await prisma.employmentContract.findFirst({
    where: { id: input.contractId, companyId: gate.gate.companyId },
    select: { id: true },
  });
  if (!contract) return { ok: false as const, reason: "not_found" as const };
  const res = await submitTermination({
    contractId: input.contractId,
    actorUserId: gate.gate.userId,
    initiator: "COMPANY",
    form: input.form,
  });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

/** Принятие заявления предприятием (или согласование другой даты). */
export async function acceptTerminationByCompany(input: {
  companyId: string;
  terminationId: string;
  agreedLastDay?: string | null;
}) {
  const gate = await companyGate(input.companyId, "prepare");
  if (!gate.ok) return { ok: false as const, reason: gate.reason };
  const row = await prisma.employmentTermination.findFirst({
    where: { id: input.terminationId, contract: { companyId: gate.gate.companyId } },
    select: { id: true },
  });
  if (!row) return { ok: false as const, reason: "not_found" as const };
  const res = await decideTermination({
    terminationId: input.terminationId,
    actorUserId: gate.gate.userId,
    side: "COMPANY",
    agreedLastDay: input.agreedLastDay ?? null,
  });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

/** Отметка сотрудника о получении уведомления компании (ТЗ: «отметка о получении»). */
export async function acknowledgeTerminationNotice(input: { terminationId: string }) {
  const userId = await viewerId();
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  const row = await prisma.employmentTermination.findFirst({
    where: { id: input.terminationId, contract: { userId } },
    select: { id: true },
  });
  if (!row) return { ok: false as const, reason: "not_found" as const };
  const res = await decideTermination({
    terminationId: input.terminationId,
    actorUserId: userId,
    side: "PERSON",
  });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

/** Отзыв своего заявления до принятия. */
export async function withdrawResignation(input: { terminationId: string }) {
  const userId = await viewerId();
  if (!userId) return { ok: false as const, reason: "unauth" as const };
  const row = await prisma.employmentTermination.findFirst({
    where: { id: input.terminationId, contract: { userId }, initiator: "PERSON" },
    select: { id: true },
  });
  if (!row) return { ok: false as const, reason: "not_found" as const };
  const res = await withdrawTermination({
    terminationId: input.terminationId,
    actorUserId: userId,
    side: "PERSON",
  });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

/** Отзыв уведомления компании до отметки сотрудника. */
export async function withdrawTerminationNotice(input: { companyId: string; terminationId: string }) {
  const gate = await companyGate(input.companyId, "owner");
  if (!gate.ok) return { ok: false as const, reason: gate.reason };
  const row = await prisma.employmentTermination.findFirst({
    where: { id: input.terminationId, contract: { companyId: gate.gate.companyId }, initiator: "COMPANY" },
    select: { id: true },
  });
  if (!row) return { ok: false as const, reason: "not_found" as const };
  const res = await withdrawTermination({
    terminationId: input.terminationId,
    actorUserId: gate.gate.userId,
    side: "COMPANY",
  });
  if (res.ok) revalidatePath("/", "layout");
  return res;
}
