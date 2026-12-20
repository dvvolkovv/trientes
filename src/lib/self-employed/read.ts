/**
 * Чтение личной бухгалтерии самозанятого (слайс HM). Правила — в `rules.ts`, запись — в
 * `write.ts`.
 *
 * **Ни одного своего правила о том, что считается работой:** список берётся из тех же
 * заказов услуг (DE), что рисует раздел «Заказы», а итог работы — сумма **подписанных**
 * смет, тем же счётом, что в `listOrders`. Второй способ посчитать то же число однажды
 * разошёлся бы с экраном заказа (урок BX).
 *
 * **Сутки — в UTC, и это сказано на экране:** точек у физлица нет, пояса взять неоткуда
 * (прецедент CL — у предприятия с точками в разных поясах отчёт тоже переходит на UTC).
 */

import { prisma } from "@/lib/prisma";
import { parseQuoteLines, type QuoteLine } from "@/lib/orders/rules";
import { expensePhotoUrl } from "@/lib/self-employed/files";
import { docBlocker, type DocBlocker, type ExpenseCategory, type SelfEmployedDocKind } from "@/lib/self-employed/rules";
import type { TaxRegime } from "@/lib/tax/vat";

export type SelfEmployedAccountView = {
  id: string;
  currency: string;
  countryCode: string | null;
  taxNumber: string | null;
  taxRegime: TaxRegime;
  taxPercent: number | null;
  requisites: string | null;
  payoutCoin: string | null;
  payoutAddress: string | null;
  activatedAt: Date;
  disabledAt: Date | null;
};

const ACCOUNT_SELECT = {
  id: true,
  currency: true,
  countryCode: true,
  taxNumber: true,
  taxRegime: true,
  taxPercent: true,
  requisites: true,
  payoutCoin: true,
  payoutAddress: true,
  activatedAt: true,
  disabledAt: true,
} as const;

function accountView(row: {
  id: string;
  currency: string;
  countryCode: string | null;
  taxNumber: string | null;
  taxRegime: string;
  taxPercent: unknown;
  requisites: string | null;
  payoutCoin: string | null;
  payoutAddress: string | null;
  activatedAt: Date;
  disabledAt: Date | null;
}): SelfEmployedAccountView {
  return {
    id: row.id,
    currency: row.currency,
    countryCode: row.countryCode,
    taxNumber: row.taxNumber,
    taxRegime: row.taxRegime as TaxRegime,
    taxPercent: row.taxPercent === null || row.taxPercent === undefined ? null : Number(row.taxPercent),
    requisites: row.requisites,
    payoutCoin: row.payoutCoin,
    payoutAddress: row.payoutAddress,
    activatedAt: row.activatedAt,
    disabledAt: row.disabledAt,
  };
}

export async function readSelfEmployedAccount(userId: string): Promise<SelfEmployedAccountView | null> {
  const row = await prisma.selfEmployedAccount.findUnique({ where: { userId }, select: ACCOUNT_SELECT });
  return row ? accountView(row) : null;
}

/** Бухгалтерия включена: выключенная строка — это «я больше это не веду», а не удаление. */
export function accountingOn(account: SelfEmployedAccountView | null): boolean {
  return Boolean(account && !account.disabledAt);
}

// ---------------------------------------------------------------------------
// Работы и документы

export type SelfEmployedDocView = {
  id: string;
  kind: SelfEmployedDocKind;
  number: number;
  currency: string;
  lines: QuoteLine[];
  total: number;
  taxPercent: number | null;
  taxTotal: number | null;
  note: string | null;
  payMethod: string | null;
  payCoin: string | null;
  payAmount: number | null;
  payRate: number | null;
  payTxHash: string | null;
  issuedAt: Date;
  cancelledAt: Date | null;
  cancelReason: string | null;
};

const DOC_SELECT = {
  id: true,
  kind: true,
  number: true,
  currency: true,
  lines: true,
  total: true,
  taxPercent: true,
  taxTotal: true,
  note: true,
  payMethod: true,
  payCoin: true,
  payAmount: true,
  payRate: true,
  payTxHash: true,
  issuedAt: true,
  cancelledAt: true,
  cancelReason: true,
} as const;

type DocRow = {
  id: string;
  kind: string;
  number: number;
  currency: string;
  lines: unknown;
  total: unknown;
  taxPercent: unknown;
  taxTotal: unknown;
  note: string | null;
  payMethod: string | null;
  payCoin: string | null;
  payAmount: unknown;
  payRate: unknown;
  payTxHash: string | null;
  issuedAt: Date;
  cancelledAt: Date | null;
  cancelReason: string | null;
};

function docView(row: DocRow): SelfEmployedDocView {
  const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));
  return {
    id: row.id,
    kind: row.kind as SelfEmployedDocKind,
    number: row.number,
    currency: row.currency,
    lines: parseQuoteLines(row.lines),
    total: Number(row.total),
    taxPercent: num(row.taxPercent),
    taxTotal: num(row.taxTotal),
    note: row.note,
    payMethod: row.payMethod,
    payCoin: row.payCoin,
    payAmount: num(row.payAmount),
    payRate: num(row.payRate),
    payTxHash: row.payTxHash,
    issuedAt: row.issuedAt,
    cancelledAt: row.cancelledAt,
    cancelReason: row.cancelReason,
  };
}

export type SelfEmployedWorkRow = {
  orderId: string;
  number: number;
  title: string;
  status: string;
  customerName: string;
  customerUsername: string;
  createdAt: Date;
  companyName: string | null;
  signedTotal: number | null;
  currency: string | null;
  actSigned: boolean;
  docs: SelfEmployedDocView[];
  invoiceBlocker: DocBlocker;
  receiptBlocker: DocBlocker;
};

/**
 * Работы мастера: заказы, по которым есть что оформить. Заказ от имени предприятия в
 * список **не идёт вовсе** (ТЗ дословно: «такой заказ уходит в бухгалтерию компании»), а
 * не показывается с погашенной кнопкой: это не его бумага (правило BI).
 */
export async function readSelfEmployedWorks(input: {
  accountId: string;
  userId: string;
  limit?: number;
}): Promise<SelfEmployedWorkRow[]> {
  const rows = await prisma.serviceOrder.findMany({
    where: { specialistUserId: input.userId, companyId: null },
    orderBy: { createdAt: "desc" },
    take: input.limit ?? 60,
    select: {
      id: true,
      number: true,
      title: true,
      status: true,
      createdAt: true,
      companyName: true,
      companyId: true,
      actSignedAt: true,
      customer: { select: { username: true, firstName: true, lastName: true, name: true } },
      quotes: { where: { signedAt: { not: null } }, select: { total: true, currency: true, lines: true } },
      selfEmployedDocs: { where: { accountId: input.accountId }, orderBy: { issuedAt: "asc" }, select: DOC_SELECT },
    },
  });

  return rows.map((row) => {
    const signed = row.quotes;
    const signedTotal = signed.length > 0 ? signed.reduce((acc, q) => acc + Number(q.total), 0) : null;
    const currency = signed[0]?.currency ?? null;
    const docs = row.selfEmployedDocs.map((d) => docView(d as DocRow));
    const live = docs.filter((d) => !d.cancelledAt);
    const state = {
      companyOrder: Boolean(row.companyId),
      signedTotal,
      currency,
      actSigned: Boolean(row.actSignedAt),
      hasInvoice: live.some((d) => d.kind === "INVOICE"),
      hasReceipt: live.some((d) => d.kind === "RECEIPT"),
    };
    const person = row.customer;
    const name = [person.firstName, person.lastName].filter(Boolean).join(" ") || person.name || person.username || "";
    return {
      orderId: row.id,
      number: row.number,
      title: row.title,
      status: row.status,
      customerName: name,
      customerUsername: person.username ?? "",
      createdAt: row.createdAt,
      companyName: row.companyName,
      signedTotal,
      currency,
      actSigned: state.actSigned,
      docs,
      invoiceBlocker: docBlocker("INVOICE", state),
      receiptBlocker: docBlocker("RECEIPT", state),
    };
  });
}

/** Документы по одному заказу — их видят **обе** стороны на странице заказа. */
export async function readOrderDocs(orderId: string): Promise<SelfEmployedDocView[]> {
  const rows = await prisma.selfEmployedDoc.findMany({
    where: { orderId },
    orderBy: { issuedAt: "asc" },
    select: DOC_SELECT,
  });
  return rows.map((row) => docView(row as DocRow));
}

// ---------------------------------------------------------------------------
// Расходы

export type SelfEmployedExpenseView = {
  id: string;
  day: string;
  category: ExpenseCategory;
  amount: number;
  currency: string;
  note: string | null;
  orderId: string | null;
  orderNumber: number | null;
  photoUrl: string | null;
};

export async function readSelfEmployedExpenses(input: {
  accountId: string;
  from?: string;
  to?: string;
  limit?: number;
}): Promise<SelfEmployedExpenseView[]> {
  const rows = await prisma.selfEmployedExpense.findMany({
    where: {
      accountId: input.accountId,
      ...(input.from || input.to ? { day: { ...(input.from ? { gte: input.from } : {}), ...(input.to ? { lte: input.to } : {}) } } : {}),
    },
    orderBy: [{ day: "desc" }, { createdAt: "desc" }],
    take: input.limit ?? 200,
    select: {
      id: true,
      day: true,
      category: true,
      amount: true,
      currency: true,
      note: true,
      orderId: true,
      photoName: true,
      order: { select: { number: true } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    day: row.day,
    category: row.category as ExpenseCategory,
    amount: Number(row.amount),
    currency: row.currency,
    note: row.note,
    orderId: row.orderId,
    orderNumber: row.order?.number ?? null,
    photoUrl: row.photoName ? expensePhotoUrl(row.id, row.photoName) : null,
  }));
}

// ---------------------------------------------------------------------------
// Отчёт

export type MoneyByCurrency = { currency: string; amount: number; count: number };

export type SelfEmployedReport = {
  from: string;
  to: string;
  currency: string;
  /** Доход — по **чекам**: счёт это требование оплаты, а не полученные деньги. */
  income: MoneyByCurrency[];
  tax: MoneyByCurrency[];
  expenses: MoneyByCurrency[];
  byCategory: { category: ExpenseCategory; rows: MoneyByCurrency[] }[];
  /** Отменённые чеки стоят рядом своим числом: консультанту нужны оба (правило CL). */
  cancelled: MoneyByCurrency[];
  /** Счета, по которым чека ещё нет: «выставлено» и «получено» — разные числа. */
  invoicedOpen: MoneyByCurrency[];
  /** Сколько документов и расходов в чужой валюте учёта — названо числом (BK). */
  otherCurrencyDocs: number;
  otherCurrencyExpenses: number;
  truncated: boolean;
};

const REPORT_MAX_ROWS = 5000;

function pushMoney(list: MoneyByCurrency[], currency: string, amount: number) {
  const row = list.find((r) => r.currency === currency);
  if (row) {
    row.amount = Math.round((row.amount + amount) * 100) / 100;
    row.count += 1;
    return;
  }
  list.push({ currency, amount: Math.round(amount * 100) / 100, count: 1 });
}

export async function readSelfEmployedReport(input: {
  accountId: string;
  currency: string;
  from: string;
  to: string;
}): Promise<SelfEmployedReport> {
  const fromAt = new Date(`${input.from}T00:00:00.000Z`);
  const toAt = new Date(`${input.to}T23:59:59.999Z`);

  const [docs, expenses] = await Promise.all([
    prisma.selfEmployedDoc.findMany({
      where: { accountId: input.accountId, issuedAt: { gte: fromAt, lte: toAt } },
      orderBy: { issuedAt: "asc" },
      take: REPORT_MAX_ROWS,
      select: { kind: true, currency: true, total: true, taxTotal: true, cancelledAt: true, orderId: true },
    }),
    prisma.selfEmployedExpense.findMany({
      where: { accountId: input.accountId, day: { gte: input.from, lte: input.to } },
      orderBy: { day: "asc" },
      take: REPORT_MAX_ROWS,
      select: { category: true, currency: true, amount: true },
    }),
  ]);

  const income: MoneyByCurrency[] = [];
  const tax: MoneyByCurrency[] = [];
  const cancelled: MoneyByCurrency[] = [];
  const invoicedOpen: MoneyByCurrency[] = [];
  const paidOrders = new Set(docs.filter((d) => d.kind === "RECEIPT" && !d.cancelledAt).map((d) => d.orderId));
  let otherCurrencyDocs = 0;

  for (const doc of docs) {
    if (doc.currency !== input.currency) otherCurrencyDocs += 1;
    if (doc.cancelledAt) {
      if (doc.kind === "RECEIPT") pushMoney(cancelled, doc.currency, Number(doc.total));
      continue;
    }
    if (doc.kind === "RECEIPT") {
      pushMoney(income, doc.currency, Number(doc.total));
      if (doc.taxTotal !== null) pushMoney(tax, doc.currency, Number(doc.taxTotal));
      continue;
    }
    // Счёт без чека по тому же заказу — это «выставлено и ещё не получено».
    if (!paidOrders.has(doc.orderId)) pushMoney(invoicedOpen, doc.currency, Number(doc.total));
  }

  const expenseRows: MoneyByCurrency[] = [];
  const byCategoryMap = new Map<ExpenseCategory, MoneyByCurrency[]>();
  let otherCurrencyExpenses = 0;
  for (const row of expenses) {
    if (row.currency !== input.currency) otherCurrencyExpenses += 1;
    pushMoney(expenseRows, row.currency, Number(row.amount));
    const key = row.category as ExpenseCategory;
    const list = byCategoryMap.get(key) ?? [];
    pushMoney(list, row.currency, Number(row.amount));
    byCategoryMap.set(key, list);
  }

  return {
    from: input.from,
    to: input.to,
    currency: input.currency,
    income,
    tax,
    expenses: expenseRows,
    byCategory: [...byCategoryMap.entries()].map(([category, rows]) => ({ category, rows })),
    cancelled,
    invoicedOpen,
    otherCurrencyDocs,
    otherCurrencyExpenses,
    truncated: docs.length >= REPORT_MAX_ROWS || expenses.length >= REPORT_MAX_ROWS,
  };
}
