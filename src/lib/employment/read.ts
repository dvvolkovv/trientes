/**
 * Чтение договоров для экранов (слайс HK). Правила — в `rules.ts`, записи — в `write.ts`.
 */
import { prisma } from "@/lib/prisma";
import { LIVE_CONTRACT_STATES } from "./rules";

export type ContractView = {
  id: string;
  number: number;
  kind: "EMPLOYMENT" | "SERVICES";
  state: string;
  position: string;
  role: string;
  roleName: string | null;
  rate: string | null;
  currency: string | null;
  rateUnit: string;
  hoursPerWeek: number | null;
  scheduleNote: string | null;
  startDate: string;
  probationUntil: string | null;
  noticeDays: number;
  terms: string | null;
  language: string;
  country: string | null;
  sentAt: string | null;
  signedByPersonAt: string | null;
  signedByCompanyAt: string | null;
  signedByCompany: string | null;
  lastDay: string | null;
  endedAt: string | null;
  person: { id: string; username: string | null; name: string | null };
  company: { id: string; name: string };
  terminations: TerminationView[];
};

export type TerminationView = {
  id: string;
  initiator: "PERSON" | "COMPANY";
  state: string;
  reasonKey: string;
  comment: string | null;
  requestedLastDay: string;
  agreedLastDay: string | null;
  submittedAt: string;
  submittedBy: string | null;
};

const SELECT = {
  id: true,
  number: true,
  kind: true,
  state: true,
  position: true,
  role: true,
  roleId: true,
  teamRole: { select: { name: true } },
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
  sentAt: true,
  signedByPersonAt: true,
  signedByCompanyAt: true,
  signedByCompany: { select: { username: true } },
  lastDay: true,
  endedAt: true,
  companyId: true,
  userId: true,
  company: { select: { id: true, displayName: true } },
  user: { select: { id: true, username: true, firstName: true, lastName: true } },
  terminations: {
    orderBy: { submittedAt: "desc" as const },
    select: {
      id: true,
      initiator: true,
      state: true,
      reasonKey: true,
      comment: true,
      requestedLastDay: true,
      agreedLastDay: true,
      submittedAt: true,
      submittedBy: { select: { username: true } },
    },
  },
} as const;

function day(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

function personName(u: { firstName: string | null; lastName: string | null }): string | null {
  const name = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
  return name || null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function toView(row: any): ContractView {
  return {
    id: row.id,
    number: row.number,
    kind: row.kind,
    state: row.state,
    position: row.position,
    role: row.role,
    roleName: row.teamRole?.name ?? null,
    rate: row.rateAmount ? String(row.rateAmount) : null,
    currency: row.rateCurrency,
    rateUnit: row.rateUnit,
    hoursPerWeek: row.hoursPerWeek,
    scheduleNote: row.scheduleNote,
    startDate: day(row.startDate) as string,
    probationUntil: day(row.probationUntil),
    noticeDays: row.noticeDays,
    terms: row.terms,
    language: row.language,
    country: row.country,
    sentAt: day(row.sentAt),
    signedByPersonAt: day(row.signedByPersonAt),
    signedByCompanyAt: day(row.signedByCompanyAt),
    signedByCompany: row.signedByCompany?.username ? `@${row.signedByCompany.username}` : null,
    lastDay: day(row.lastDay),
    endedAt: day(row.endedAt),
    person: { id: row.user.id, username: row.user.username, name: personName(row.user) },
    company: { id: row.company.id, name: row.company.displayName },
    terminations: row.terminations.map((t: any) => ({
      id: t.id,
      initiator: t.initiator,
      state: t.state,
      reasonKey: t.reasonKey,
      comment: t.comment,
      requestedLastDay: day(t.requestedLastDay) as string,
      agreedLastDay: day(t.agreedLastDay),
      submittedAt: day(t.submittedAt) as string,
      submittedBy: t.submittedBy?.username ? `@${t.submittedBy.username}` : null,
    })),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Договоры предприятия, свежие первыми. */
export async function readCompanyContracts(companyId: string): Promise<ContractView[]> {
  const rows = await prisma.employmentContract.findMany({
    where: { companyId },
    orderBy: [{ state: "asc" }, { createdAt: "desc" }],
    take: 200,
    select: SELECT,
  });
  return rows.map(toView);
}

/** Договоры человека по этому предприятию. */
export async function readPersonContracts(companyId: string, userId: string): Promise<ContractView[]> {
  const rows = await prisma.employmentContract.findMany({
    where: { companyId, userId },
    orderBy: { createdAt: "desc" },
    select: SELECT,
  });
  return rows.map(toView);
}

/** Один договор по номеру строки. Права проверяет вызывающий. */
export async function readContract(contractId: string): Promise<ContractView | null> {
  const row = await prisma.employmentContract.findUnique({ where: { id: contractId }, select: SELECT });
  return row ? toView(row) : null;
}

/**
 * Состояние живого договора человека с этим предприятием — им решается, можно ли уйти
 * кнопкой (`canLeaveByButton`).
 */
export async function liveContractState(companyId: string, userId: string): Promise<string | null> {
  const row = await prisma.employmentContract.findFirst({
    where: { companyId, userId, state: { in: [...LIVE_CONTRACT_STATES] } },
    orderBy: { createdAt: "desc" },
    select: { state: true },
  });
  return row?.state ?? null;
}
