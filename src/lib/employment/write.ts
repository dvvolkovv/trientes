/**
 * Двери трудового договора (слайс HK). Правила — в `rules.ts`, здесь только записи.
 *
 * Членство в команде заводит **подпись человека** и только через `grantMembership` —
 * единственного автора членства (правило BI).
 */
import type { CompanyRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { NOT_DELETED } from "@/lib/soft-delete";
import { grantMembership } from "@/lib/company-team/membership";
import { logCompanyAction } from "@/lib/company-team/journal";
import { notifyInUserLocale } from "@/lib/notify-user-locale";
import { resetPayLinkOnOwnerLoss } from "@/lib/pay-link/store";
import {
  LIVE_CONTRACT_STATES,
  validateContract,
  validateTermination,
  type ContractInput,
  type ContractReason,
  type TerminationInput,
  type TerminationReasonCode,
} from "./rules";

export type WriteReason =
  | ContractReason
  | TerminationReasonCode
  | "unauth"
  | "forbidden"
  | "not_found"
  | "not_draft"
  | "not_sent"
  | "not_active"
  | "already_live"
  | "self"
  | "not_member_role"
  | "no_termination"
  | "not_submitted"
  | "not_yours";

export type WriteResult<T = unknown> =
  | ({ ok: true } & T)
  | { ok: false; reason: WriteReason; minimum?: number; earliest?: string };

/** Законный минимум срока предупреждения страны предприятия (`CountryProfile.noticeDays`). */
export async function minNoticeDaysFor(country: string | null | undefined): Promise<number | null> {
  if (!country) return null;
  const profile = await prisma.countryProfile.findUnique({
    where: { country: country.toUpperCase() },
    select: { active: true, noticeDays: true },
  });
  if (!profile || profile.active === false) return null;
  return profile.noticeDays ?? null;
}

/**
 * Черновик договора: создание и правка. Готовит носитель `hiring: EDIT`, проверку права
 * делает вызывающий (действие) — здесь только запись.
 */
export async function saveContractDraft(input: {
  companyId: string;
  companyCountry: string | null;
  language: string;
  personUserId: string;
  actorUserId: string;
  contractId?: string | null;
  form: ContractInput;
}): Promise<WriteResult<{ contractId: string }>> {
  if (input.personUserId === input.actorUserId) return { ok: false, reason: "self" };
  const minimum = await minNoticeDaysFor(input.companyCountry);
  const check = validateContract(input.form, minimum);
  if (!check.ok) return { ok: false, reason: check.reason, minimum: check.minimum };
  const data = check.data;

  // Своя роль предприятия должна принадлежать этому же предприятию: иначе договор выдал бы
  // набор прав, заведённый кем-то другим.
  if (data.roleId) {
    const role = await prisma.companyTeamRole.findFirst({
      where: { id: data.roleId, companyId: input.companyId },
      select: { id: true },
    });
    if (!role) return { ok: false, reason: "role_invalid" };
  }

  const fields = {
    kind: data.kind,
    position: data.position,
    role: data.role as CompanyRole,
    roleId: data.roleId,
    rateAmount: data.rateAmount,
    rateCurrency: data.rateCurrency,
    rateUnit: data.rateUnit,
    hoursPerWeek: data.hoursPerWeek,
    scheduleNote: data.scheduleNote,
    startDate: data.startDate,
    probationUntil: data.probationUntil,
    noticeDays: data.noticeDays,
    terms: data.terms,
    language: input.language,
    country: input.companyCountry,
  };

  if (input.contractId) {
    const existing = await prisma.employmentContract.findFirst({
      where: { id: input.contractId, companyId: input.companyId },
      select: { id: true, state: true },
    });
    if (!existing) return { ok: false, reason: "not_found" };
    // Отправленный договор не правится: человек увидел бы одобренным не то, что
    // подписывал (дословно разбор CC о подменённом ролике). Отозвать и завести заново.
    if (existing.state !== "DRAFT") return { ok: false, reason: "not_draft" };
    await prisma.employmentContract.update({ where: { id: existing.id }, data: fields });
    return { ok: true, contractId: existing.id };
  }

  // Живой договор на пару один: два действующих обязательства об одной работе человек
  // читать не сможет (правило BC об одном предложении на товар).
  const live = await prisma.employmentContract.findFirst({
    where: { companyId: input.companyId, userId: input.personUserId, state: { in: [...LIVE_CONTRACT_STATES, "DRAFT"] } },
    select: { id: true },
  });
  if (live) return { ok: false, reason: "already_live" };

  const created = await prisma.$transaction(async (tx) => {
    const company = await tx.company.update({
      where: { id: input.companyId },
      data: { contractSeq: { increment: 1 } },
      select: { contractSeq: true },
    });
    return tx.employmentContract.create({
      data: {
        companyId: input.companyId,
        userId: input.personUserId,
        number: company.contractSeq,
        state: "DRAFT",
        ...fields,
      },
      select: { id: true },
    });
  });
  return { ok: true, contractId: created.id };
}

/** Отправка договора человеку: снимок условий и весть на языке его кабинета. */
export async function sendContract(input: {
  contractId: string;
  companyId: string;
  actorUserId: string;
}): Promise<WriteResult> {
  const row = await prisma.employmentContract.findFirst({
    where: { id: input.contractId, companyId: input.companyId },
    select: {
      id: true,
      state: true,
      userId: true,
      number: true,
      kind: true,
      position: true,
      role: true,
      roleId: true,
      rateAmount: true,
      rateCurrency: true,
      rateUnit: true,
      hoursPerWeek: true,
      scheduleNote: true,
      startDate: true,
      probationUntil: true,
      noticeDays: true,
      terms: true,
      language: true,
      country: true,
      company: { select: { displayName: true } },
    },
  });
  if (!row) return { ok: false, reason: "not_found" };
  if (row.state !== "DRAFT") return { ok: false, reason: "not_draft" };

  const snapshot = {
    kind: row.kind,
    position: row.position,
    role: row.role,
    rate: row.rateAmount ? String(row.rateAmount) : null,
    currency: row.rateCurrency,
    rateUnit: row.rateUnit,
    hoursPerWeek: row.hoursPerWeek,
    scheduleNote: row.scheduleNote,
    startDate: row.startDate.toISOString().slice(0, 10),
    probationUntil: row.probationUntil ? row.probationUntil.toISOString().slice(0, 10) : null,
    noticeDays: row.noticeDays,
    terms: row.terms,
    language: row.language,
    country: row.country,
  };

  await prisma.employmentContract.updateMany({
    where: { id: row.id, state: "DRAFT" },
    data: { state: "SENT", sentAt: new Date(), sentById: input.actorUserId, snapshot },
  });

  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: input.actorUserId,
    action: "CONTRACT_SENT",
    subject: row.position,
    meta: { number: row.number, contractId: row.id },
  });
  void notifyInUserLocale({
    userId: row.userId,
    source: "work",
    key: "notify.employment.sent",
    vars: { company: row.company.displayName, position: row.position },
    path: `/cabinet/companies/${input.companyId}`,
    companyId: input.companyId,
  }).catch(() => {});
  return { ok: true };
}

/**
 * Подпись человека. Она и заводит членство: «после подписи человек автоматически попадает
 * в команду с ролью» (ТЗ). Подпись компании ставит владелец отдельной дверью — договор
 * действует, когда подписали обе стороны.
 */
export async function signContractByPerson(input: {
  contractId: string;
  userId: string;
}): Promise<WriteResult> {
  const row = await prisma.employmentContract.findFirst({
    where: { id: input.contractId, userId: input.userId },
    select: {
      id: true,
      state: true,
      companyId: true,
      role: true,
      roleId: true,
      position: true,
      number: true,
      signedByCompanyAt: true,
      company: { select: { displayName: true, deletedAt: true } },
    },
  });
  if (!row || row.company.deletedAt) return { ok: false, reason: "not_found" };
  if (row.state !== "SENT") return { ok: false, reason: "not_sent" };

  const now = new Date();
  // Гонку двух нажатий снимает условный `updateMany` по прежнему состоянию.
  const claimed = await prisma.employmentContract.updateMany({
    where: { id: row.id, state: "SENT" },
    data: { state: "ACTIVE", signedByPersonAt: now },
  });
  if (claimed.count === 0) return { ok: false, reason: "not_sent" };

  await grantMembership({
    companyId: row.companyId,
    userId: input.userId,
    role: row.role,
    roleId: row.roleId,
  });

  await logCompanyAction({
    companyId: row.companyId,
    actorUserId: input.userId,
    action: "CONTRACT_SIGNED",
    subject: row.position,
    meta: { number: row.number, contractId: row.id },
  });
  void notifyOwnersOfCompany(row.companyId, input.userId, "notify.employment.signed", {
    position: row.position,
    company: row.company.displayName,
  }).catch(() => {});
  return { ok: true };
}

/** Подпись от имени предприятия — только владелец (договор это обязательство платить). */
export async function signContractByCompany(input: {
  contractId: string;
  companyId: string;
  actorUserId: string;
}): Promise<WriteResult> {
  const row = await prisma.employmentContract.findFirst({
    where: { id: input.contractId, companyId: input.companyId },
    select: { id: true, state: true, signedByCompanyAt: true, position: true, number: true },
  });
  if (!row) return { ok: false, reason: "not_found" };
  if (row.state === "DRAFT" || row.state === "DECLINED" || row.state === "WITHDRAWN") {
    return { ok: false, reason: "not_sent" };
  }
  if (row.signedByCompanyAt) return { ok: true };
  await prisma.employmentContract.update({
    where: { id: row.id },
    data: { signedByCompanyAt: new Date(), signedByCompanyId: input.actorUserId },
  });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: input.actorUserId,
    action: "CONTRACT_COMPANY_SIGNED",
    subject: row.position,
    meta: { number: row.number, contractId: row.id },
  });
  return { ok: true };
}

/** Человек отказался подписывать. */
export async function declineContract(input: { contractId: string; userId: string }): Promise<WriteResult> {
  const row = await prisma.employmentContract.findFirst({
    where: { id: input.contractId, userId: input.userId },
    select: { id: true, state: true, companyId: true, position: true, number: true },
  });
  if (!row) return { ok: false, reason: "not_found" };
  if (row.state !== "SENT") return { ok: false, reason: "not_sent" };
  const res = await prisma.employmentContract.updateMany({
    where: { id: row.id, state: "SENT" },
    data: { state: "DECLINED", declinedAt: new Date() },
  });
  if (res.count === 0) return { ok: false, reason: "not_sent" };
  await logCompanyAction({
    companyId: row.companyId,
    actorUserId: input.userId,
    action: "CONTRACT_DECLINED",
    subject: row.position,
    meta: { number: row.number, contractId: row.id },
  });
  void notifyOwnersOfCompany(row.companyId, input.userId, "notify.employment.declined", {
    position: row.position,
  }).catch(() => {});
  return { ok: true };
}

/** Предприятие отозвало неподписанный договор. */
export async function withdrawContract(input: {
  contractId: string;
  companyId: string;
  actorUserId: string;
}): Promise<WriteResult> {
  const row = await prisma.employmentContract.findFirst({
    where: { id: input.contractId, companyId: input.companyId },
    select: { id: true, state: true, userId: true, position: true, number: true },
  });
  if (!row) return { ok: false, reason: "not_found" };
  if (row.state !== "SENT" && row.state !== "DRAFT") return { ok: false, reason: "not_sent" };
  await prisma.employmentContract.updateMany({
    where: { id: row.id, state: row.state },
    data: { state: "WITHDRAWN", withdrawnAt: new Date() },
  });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: input.actorUserId,
    action: "CONTRACT_WITHDRAWN",
    subject: row.position,
    meta: { number: row.number, contractId: row.id },
  });
  if (row.state === "SENT") {
    void notifyInUserLocale({
      userId: row.userId,
      source: "work",
      key: "notify.employment.withdrawn",
      vars: { position: row.position },
      path: `/cabinet/companies/${input.companyId}`,
      companyId: input.companyId,
    }).catch(() => {});
  }
  return { ok: true };
}

/**
 * Заявление сотрудника или уведомление компании. Одна дверь на обе стороны: правило «уйти
 * можно одной кнопкой» заменено заявлением, и зеркально компания обязана уведомлять —
 * иначе договор обходился бы удалением из команды.
 */
export async function submitTermination(input: {
  contractId: string;
  actorUserId: string;
  initiator: "PERSON" | "COMPANY";
  form: TerminationInput;
}): Promise<WriteResult<{ lastDay: string }>> {
  const row = await prisma.employmentContract.findUnique({
    where: { id: input.contractId },
    select: {
      id: true,
      state: true,
      companyId: true,
      userId: true,
      noticeDays: true,
      position: true,
      number: true,
      company: { select: { displayName: true } },
    },
  });
  if (!row) return { ok: false, reason: "not_found" };
  if (row.state !== "ACTIVE") return { ok: false, reason: "not_active" };
  if (input.initiator === "PERSON" && row.userId !== input.actorUserId) {
    return { ok: false, reason: "not_yours" };
  }

  const open = await prisma.employmentTermination.findFirst({
    where: { contractId: row.id, state: { in: ["SUBMITTED", "ACCEPTED"] } },
    select: { id: true },
  });
  if (open) return { ok: false, reason: "already_live" };

  const now = new Date();
  const check = validateTermination(input.form, {
    initiator: input.initiator,
    submittedAt: now,
    noticeDays: row.noticeDays,
  });
  if (!check.ok) return { ok: false, reason: check.reason, earliest: check.earliest };

  await prisma.$transaction(async (tx) => {
    await tx.employmentTermination.create({
      data: {
        contractId: row.id,
        initiator: input.initiator,
        reasonKey: check.data.reasonKey,
        comment: check.data.comment,
        requestedLastDay: check.data.requestedLastDay,
        submittedById: input.actorUserId,
      },
    });
    // Последний день пишется на сам договор: по нему прогон закрывает доступ, и второе
    // число рядом разошлось бы с первым (правило BI).
    await tx.employmentContract.update({
      where: { id: row.id },
      data: { lastDay: check.data.requestedLastDay },
    });
  });

  await logCompanyAction({
    companyId: row.companyId,
    actorUserId: input.actorUserId,
    action: input.initiator === "PERSON" ? "TERMINATION_SUBMITTED" : "TERMINATION_NOTICE_SENT",
    subject: row.position,
    meta: {
      number: row.number,
      contractId: row.id,
      reason: check.data.reasonKey,
      lastDay: check.data.requestedLastDay.toISOString().slice(0, 10),
    },
  });

  const lastDay = check.data.requestedLastDay.toISOString().slice(0, 10);
  if (input.initiator === "PERSON") {
    void notifyOwnersOfCompany(row.companyId, input.actorUserId, "notify.employment.resignation", {
      position: row.position,
      lastDay,
    }).catch(() => {});
  } else {
    void notifyInUserLocale({
      userId: row.userId,
      source: "work",
      key: "notify.employment.notice",
      vars: { company: row.company.displayName, lastDay },
      path: `/cabinet/companies/${row.companyId}`,
      companyId: row.companyId,
    }).catch(() => {});
  }
  return { ok: true, lastDay };
}

/**
 * Принятие заявления другой стороной. У уведомления компании это отметка о получении
 * сотрудником (ТЗ: «отметка о получении»). Вторая сторона вправе назвать **более поздний**
 * день по соглашению сторон; раньше запрошенного — нет: это сокращение чужого срока.
 */
export async function decideTermination(input: {
  terminationId: string;
  actorUserId: string;
  side: "PERSON" | "COMPANY";
  agreedLastDay?: string | null;
}): Promise<WriteResult> {
  const row = await prisma.employmentTermination.findUnique({
    where: { id: input.terminationId },
    select: {
      id: true,
      state: true,
      initiator: true,
      requestedLastDay: true,
      contract: {
        select: { id: true, companyId: true, userId: true, position: true, number: true, state: true },
      },
    },
  });
  if (!row) return { ok: false, reason: "not_found" };
  if (row.state !== "SUBMITTED") return { ok: false, reason: "not_submitted" };
  // Своё же заявление не принимают: принятие это ответ другой стороны (правило четырёх
  // глаз в своём, маленьком виде).
  if (row.initiator === input.side) return { ok: false, reason: "forbidden" };

  let agreed: Date | null = null;
  if (input.agreedLastDay) {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(input.agreedLastDay)
      ? new Date(`${input.agreedLastDay}T00:00:00.000Z`)
      : null;
    if (!parsed || Number.isNaN(parsed.getTime())) return { ok: false, reason: "last_day_invalid" };
    if (parsed.getTime() < row.requestedLastDay.getTime()) {
      return { ok: false, reason: "last_day_too_soon", earliest: row.requestedLastDay.toISOString().slice(0, 10) };
    }
    agreed = parsed;
  }
  const lastDay = agreed ?? row.requestedLastDay;

  await prisma.$transaction(async (tx) => {
    await tx.employmentTermination.updateMany({
      where: { id: row.id, state: "SUBMITTED" },
      data: { state: "ACCEPTED", decidedAt: new Date(), decidedById: input.actorUserId, agreedLastDay: agreed },
    });
    await tx.employmentContract.update({ where: { id: row.contract.id }, data: { lastDay } });
  });

  await logCompanyAction({
    companyId: row.contract.companyId,
    actorUserId: input.actorUserId,
    action: "TERMINATION_ACCEPTED",
    subject: row.contract.position,
    meta: { number: row.contract.number, lastDay: lastDay.toISOString().slice(0, 10) },
  });

  const vars = { position: row.contract.position, lastDay: lastDay.toISOString().slice(0, 10) };
  if (input.side === "COMPANY") {
    void notifyInUserLocale({
      userId: row.contract.userId,
      source: "work",
      key: "notify.employment.accepted",
      vars,
      path: `/cabinet/companies/${row.contract.companyId}`,
      companyId: row.contract.companyId,
    }).catch(() => {});
  } else {
    void notifyOwnersOfCompany(row.contract.companyId, input.actorUserId, "notify.employment.acknowledged", vars).catch(
      () => {},
    );
  }
  return { ok: true };
}

/** Отзыв заявления до принятия (ТЗ: «до принятия сотрудник может отозвать заявление»). */
export async function withdrawTermination(input: {
  terminationId: string;
  actorUserId: string;
  side: "PERSON" | "COMPANY";
}): Promise<WriteResult> {
  const row = await prisma.employmentTermination.findUnique({
    where: { id: input.terminationId },
    select: {
      id: true,
      state: true,
      initiator: true,
      contract: { select: { id: true, companyId: true, position: true, number: true } },
    },
  });
  if (!row) return { ok: false, reason: "not_found" };
  if (row.state !== "SUBMITTED") return { ok: false, reason: "not_submitted" };
  if (row.initiator !== input.side) return { ok: false, reason: "forbidden" };
  await prisma.$transaction(async (tx) => {
    await tx.employmentTermination.updateMany({
      where: { id: row.id, state: "SUBMITTED" },
      data: { state: "WITHDRAWN", withdrawnAt: new Date() },
    });
    // Последний день снимается: договор снова без конца.
    await tx.employmentContract.update({ where: { id: row.contract.id }, data: { lastDay: null } });
  });
  await logCompanyAction({
    companyId: row.contract.companyId,
    actorUserId: input.actorUserId,
    action: "TERMINATION_WITHDRAWN",
    subject: row.contract.position,
    meta: { number: row.contract.number },
  });
  return { ok: true };
}

/**
 * Конец договора: членство снимается, договор помечается `ENDED`. Зовёт прогон воркера в
 * последний рабочий день — доступ это строка `CompanyMember`, и «истекло» выводить в
 * десятках выборок нельзя (урок BX).
 */
export async function endContract(contractId: string): Promise<boolean> {
  const row = await prisma.employmentContract.findUnique({
    where: { id: contractId },
    select: { id: true, state: true, companyId: true, userId: true, position: true, number: true },
  });
  if (!row || row.state !== "ACTIVE") return false;
  const closed = await prisma.employmentContract.updateMany({
    where: { id: row.id, state: "ACTIVE" },
    data: { state: "ENDED", endedAt: new Date() },
  });
  if (closed.count === 0) return false;

  const member = await prisma.companyMember.findUnique({
    where: { companyId_userId: { companyId: row.companyId, userId: row.userId } },
    select: { role: true },
  });
  if (member) {
    // Последнего владельца не выпускаем и здесь (правило фазы 10): предприятие осталось бы
    // без того, кто отвечает перед модерацией. Договор при этом закрыт — обязательства
    // кончились, а доступ владельца остаётся его собственным делом.
    const owners =
      member.role === "OWNER"
        ? await prisma.companyMember.count({ where: { companyId: row.companyId, role: "OWNER" } })
        : 0;
    if (member.role !== "OWNER" || owners > 1) {
      await prisma.companyMember.delete({
        where: { companyId_userId: { companyId: row.companyId, userId: row.userId } },
      });
      await resetPayLinkOnOwnerLoss({
        companyId: row.companyId,
        leavingUserId: row.userId,
        actor: { userId: null, ip: null, userAgent: null },
      });
    }
  }

  await prisma.employmentTermination.updateMany({
    where: { contractId: row.id, state: "ACCEPTED" },
    data: { state: "DONE" },
  });
  await logCompanyAction({
    companyId: row.companyId,
    actorUserId: null,
    action: "CONTRACT_ENDED",
    subject: row.position,
    meta: { number: row.number, contractId: row.id },
  });
  void notifyInUserLocale({
    userId: row.userId,
    source: "work",
    key: "notify.employment.ended",
    vars: { position: row.position },
    path: `/cabinet/companies`,
    companyId: row.companyId,
  }).catch(() => {});
  void notifyOwnersOfCompany(row.companyId, null, "notify.employment.endedCompany", {
    position: row.position,
  }).catch(() => {});
  return true;
}

/** Весть владельцам предприятия на языке кабинета каждого. */
async function notifyOwnersOfCompany(
  companyId: string,
  skipUserId: string | null,
  key: string,
  vars: Record<string, string | number>,
): Promise<void> {
  const [company, owners] = await Promise.all([
    prisma.company.findFirst({ where: { id: companyId, ...NOT_DELETED }, select: { displayName: true } }),
    prisma.companyMember.findMany({ where: { companyId, role: "OWNER" }, select: { userId: true } }),
  ]);
  if (!company) return;
  for (const o of owners) {
    if (skipUserId && o.userId === skipUserId) continue;
    void notifyInUserLocale({
      userId: o.userId,
      source: "work",
      key,
      vars: { company: company.displayName, ...vars },
      path: `/cabinet/companies/${companyId}/staff`,
      companyId,
    }).catch(() => {});
  }
}
