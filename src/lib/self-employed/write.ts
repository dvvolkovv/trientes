/**
 * Запись личной бухгалтерии самозанятого (слайс HM). Правила — в `rules.ts`, чтение — в
 * `read.ts`. Права проверяет вызывающий: у записи один автор — серверные действия
 * `src/app/actions/self-employed.ts` и дверь расхода `POST /api/self-employed/expense`.
 *
 * **Нумерация без пропусков** (ТЗ дословно): номер берётся `increment`-ом внутри той же
 * транзакции, что создаёт документ (приём `Company.saleSeq` в CK) — два одновременных
 * нажатия номера не повторят. Отменённый документ номер **не освобождает**: иначе
 * сквозная нумерация получила бы дыру.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { docBlocker, docTax, type DocBlocker, type DocValue } from "@/lib/self-employed/rules";
import type { AccountValue, ExpenseValue } from "@/lib/self-employed/rules";
import type { TaxRegime } from "@/lib/tax/vat";

export type SelfEmployedWriteResult = { ok: true; id?: string; number?: number } | { ok: false; reason: string };

/** Завести или поправить бухгалтерию человека. Одна строка на человека (@@unique). */
export async function saveSelfEmployedAccount(userId: string, value: AccountValue): Promise<SelfEmployedWriteResult> {
  const row = await prisma.selfEmployedAccount.upsert({
    where: { userId },
    create: {
      userId,
      currency: value.currency,
      countryCode: value.countryCode,
      taxNumber: value.taxNumber,
      taxRegime: value.taxRegime,
      taxPercent: value.taxPercent,
      requisites: value.requisites,
      payoutCoin: value.payoutCoin,
      payoutAddress: value.payoutAddress,
    },
    update: {
      currency: value.currency,
      countryCode: value.countryCode,
      taxNumber: value.taxNumber,
      taxRegime: value.taxRegime,
      taxPercent: value.taxPercent,
      requisites: value.requisites,
      payoutCoin: value.payoutCoin,
      payoutAddress: value.payoutAddress,
      disabledAt: null,
    },
    select: { id: true },
  });
  return { ok: true, id: row.id };
}

/**
 * Выключить раздел. Строку не удаляем: по ней выписаны документы с номерами, и снос стёр
 * бы ответ «кто и по какому счёту получил деньги» (правила BC, BV, DF).
 */
export async function disableSelfEmployedAccount(userId: string): Promise<SelfEmployedWriteResult> {
  const updated = await prisma.selfEmployedAccount.updateMany({
    where: { userId, disabledAt: null },
    data: { disabledAt: new Date() },
  });
  if (updated.count === 0) return { ok: false, reason: "not_found" };
  return { ok: true };
}

/**
 * Выставить счёт или чек по заказу. Строки — **снимок** подписанных смет: смету правят
 * новой версией (DE), а выставленная бумага обязана остаться прежней.
 */
export async function issueSelfEmployedDoc(input: {
  userId: string;
  accountId: string;
  orderId: string;
  value: DocValue;
}): Promise<SelfEmployedWriteResult> {
  const { userId, accountId, orderId, value } = input;

  const order = await prisma.serviceOrder.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      specialistUserId: true,
      companyId: true,
      actSignedAt: true,
      quotes: { where: { signedAt: { not: null } }, orderBy: { version: "asc" }, select: { total: true, currency: true, lines: true } },
      selfEmployedDocs: { where: { accountId, cancelledAt: null }, select: { kind: true } },
    },
  });
  if (!order || order.specialistUserId !== userId) return { ok: false, reason: "not_found" };

  const signed = order.quotes;
  const signedTotal = signed.length > 0 ? signed.reduce((acc, q) => acc + Number(q.total), 0) : null;
  const currency = signed[0]?.currency ?? null;
  const blocker: DocBlocker = docBlocker(value.kind, {
    companyOrder: Boolean(order.companyId),
    signedTotal,
    currency,
    actSigned: Boolean(order.actSignedAt),
    hasInvoice: order.selfEmployedDocs.some((d) => d.kind === "INVOICE"),
    hasReceipt: order.selfEmployedDocs.some((d) => d.kind === "RECEIPT"),
  });
  if (blocker) return { ok: false, reason: blocker };
  if (signedTotal === null || currency === null) return { ok: false, reason: "no_quote" };

  // Строки всех подписанных смет подряд: доп. работы — та же бумага, ТЗ считает их вместе.
  const lines = signed.flatMap((q) => (Array.isArray(q.lines) ? (q.lines as Prisma.InputJsonValue[]) : []));

  const account = await prisma.selfEmployedAccount.findUnique({
    where: { id: accountId },
    select: { taxRegime: true, taxPercent: true },
  });
  if (!account) return { ok: false, reason: "not_found" };
  const tax = docTax(
    signedTotal,
    account.taxPercent === null ? null : Number(account.taxPercent),
    account.taxRegime as TaxRegime,
  );

  const created = await prisma.$transaction(async (tx) => {
    const seqField = value.kind === "INVOICE" ? "invoiceSeq" : "receiptSeq";
    const bumped = await tx.selfEmployedAccount.update({
      where: { id: accountId },
      data: { [seqField]: { increment: 1 } },
      select: { invoiceSeq: true, receiptSeq: true },
    });
    const number = value.kind === "INVOICE" ? bumped.invoiceSeq : bumped.receiptSeq;
    return tx.selfEmployedDoc.create({
      data: {
        accountId,
        orderId,
        kind: value.kind,
        number,
        currency,
        lines,
        total: signedTotal,
        taxPercent: tax.percent,
        taxTotal: tax.tax,
        note: value.note,
        payMethod: value.payMethod,
        payCoin: value.payCoin,
        payAmount: value.payAmount,
        payRate: value.payRate,
        payTxHash: value.payTxHash,
      },
      select: { id: true, number: true },
    });
  });

  return { ok: true, id: created.id, number: created.number };
}

/** Отмена документа с причиной: строка остаётся, в доходы не идёт (правило CK). */
export async function cancelSelfEmployedDoc(input: {
  userId: string;
  accountId: string;
  docId: string;
  reason: string;
}): Promise<SelfEmployedWriteResult> {
  const reason = input.reason.trim();
  if (reason.length < 3) return { ok: false, reason: "reason_required" };
  const updated = await prisma.selfEmployedDoc.updateMany({
    where: { id: input.docId, accountId: input.accountId, cancelledAt: null },
    data: { cancelledAt: new Date(), cancelReason: reason.slice(0, 300) },
  });
  if (updated.count === 0) return { ok: false, reason: "not_found" };
  return { ok: true };
}

/** Расход. Заказ принимается только свой — чужой номер в расходе ничего не значит. */
export async function addSelfEmployedExpense(input: {
  userId: string;
  accountId: string;
  value: ExpenseValue;
  photoName: string | null;
}): Promise<SelfEmployedWriteResult> {
  let orderId: string | null = null;
  if (input.value.orderId) {
    const order = await prisma.serviceOrder.findUnique({
      where: { id: input.value.orderId },
      select: { id: true, specialistUserId: true },
    });
    if (!order || order.specialistUserId !== input.userId) return { ok: false, reason: "order_unknown" };
    orderId = order.id;
  }

  const row = await prisma.selfEmployedExpense.create({
    data: {
      accountId: input.accountId,
      orderId,
      day: input.value.day,
      category: input.value.category,
      amount: input.value.amount,
      currency: input.value.currency,
      note: input.value.note,
      photoName: input.photoName,
    },
    select: { id: true },
  });
  return { ok: true, id: row.id };
}

/**
 * Удалить расход. В отличие от документа, у расхода нет номера и второй стороны: ошибочно
 * набранная строка событием не является (разбор CR о строках книги).
 */
export async function deleteSelfEmployedExpense(input: {
  accountId: string;
  expenseId: string;
}): Promise<SelfEmployedWriteResult & { photoName?: string | null }> {
  const row = await prisma.selfEmployedExpense.findFirst({
    where: { id: input.expenseId, accountId: input.accountId },
    select: { id: true, photoName: true },
  });
  if (!row) return { ok: false, reason: "not_found" };
  await prisma.selfEmployedExpense.delete({ where: { id: row.id } });
  return { ok: true, photoName: row.photoName };
}
