/**
 * Чтение подарочных сертификатов (слайс IU): кабинет продавца, кабинет владельца и
 * касса. Состояние выводится правилом `certState`, а не хранится.
 */
import { prisma } from "@/lib/prisma";
import { certState, type CertState } from "@/lib/certificates/rules";
import { hashCertificateCode, normalizeCertificateCode } from "@/lib/certificates/code";

export type CertRedemptionRow = {
  id: string;
  amount: number;
  at: Date;
  saleNumber: number;
  reversed: boolean;
};

export type CertRow = {
  id: string;
  number: number;
  codePrefix: string;
  currency: string;
  amount: number;
  balance: number;
  expiresAt: Date;
  createdAt: Date;
  state: CertState;
  issuedToName: string | null;
  issuedToEmail: string | null;
  held: boolean;
  payment: string;
  cancelReason: string | null;
  redemptions: CertRedemptionRow[];
};

const SELECT = {
  id: true,
  number: true,
  codePrefix: true,
  currency: true,
  amount: true,
  balance: true,
  expiresAt: true,
  createdAt: true,
  status: true,
  issuedToName: true,
  issuedToEmail: true,
  holderUserId: true,
  payment: true,
  cancelReason: true,
  redemptions: {
    orderBy: { createdAt: "desc" as const },
    take: 50,
    select: { id: true, amount: true, createdAt: true, reversedAt: true, sale: { select: { number: true } } },
  },
} as const;

type Raw = {
  id: string;
  number: number;
  codePrefix: string;
  currency: string;
  amount: unknown;
  balance: unknown;
  expiresAt: Date;
  createdAt: Date;
  status: string;
  issuedToName: string | null;
  issuedToEmail: string | null;
  holderUserId: string | null;
  payment: string;
  cancelReason: string | null;
  redemptions: { id: string; amount: unknown; createdAt: Date; reversedAt: Date | null; sale: { number: number } }[];
};

function toRow(r: Raw, now: Date): CertRow {
  const balance = Number(r.balance);
  return {
    id: r.id,
    number: r.number,
    codePrefix: r.codePrefix,
    currency: r.currency,
    amount: Number(r.amount),
    balance,
    expiresAt: r.expiresAt,
    createdAt: r.createdAt,
    state: certState({ status: r.status, balance, expiresAt: r.expiresAt }, now),
    issuedToName: r.issuedToName,
    issuedToEmail: r.issuedToEmail,
    held: Boolean(r.holderUserId),
    payment: r.payment,
    cancelReason: r.cancelReason,
    redemptions: r.redemptions.map((x) => ({
      id: x.id,
      amount: Number(x.amount),
      at: x.createdAt,
      saleNumber: x.sale.number,
      reversed: Boolean(x.reversedAt),
    })),
  };
}

export async function readCompanyCertificates(companyId: string, take = 200): Promise<CertRow[]> {
  const rows = await prisma.giftCertificate.findMany({
    where: { companyId },
    orderBy: { createdAt: "desc" },
    take,
    select: SELECT,
  });
  const now = new Date();
  return rows.map((r) => toRow(r as Raw, now));
}

export type HeldCertRow = CertRow & { companyId: string; companyName: string };

export async function readHeldCertificates(userId: string): Promise<HeldCertRow[]> {
  const rows = await prisma.giftCertificate.findMany({
    where: { holderUserId: userId },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { ...SELECT, companyId: true, company: { select: { displayName: true } } },
  });
  const now = new Date();
  return rows.map((r) => ({
    ...toRow(r as unknown as Raw, now),
    companyId: r.companyId,
    companyName: r.company.displayName,
  }));
}

/** Сертификат по набранному коду — только этого предприятия (касса чужой не примет). */
export async function findCompanyCertificateByCode(companyId: string, raw: string) {
  const code = normalizeCertificateCode(raw);
  if (!code) return null;
  const row = await prisma.giftCertificate.findUnique({
    where: { codeHash: hashCertificateCode(code) },
    select: { id: true, companyId: true, number: true, status: true, balance: true, expiresAt: true, currency: true },
  });
  if (!row || row.companyId !== companyId) return null;
  return { ...row, balance: Number(row.balance) };
}

/** Живые сертификаты владельца — число на плитке кабинета. */
export async function countHeldActive(userId: string): Promise<number> {
  return prisma.giftCertificate.count({
    where: { holderUserId: userId, status: "ACTIVE", balance: { gt: 0 }, expiresAt: { gt: new Date() } },
  });
}
