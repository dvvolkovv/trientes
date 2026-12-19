/**
 * Журнал проводок — чистая функция над фактами, без Prisma (слайс HJ, раздел 2 спеки
 * `docs/superpowers/specs/2026-12-19-accounting-journal-design.md`).
 *
 * **Проводки — производная, а не таблица.** У каждого числа один автор: выручку и налог
 * записывает касса (CK, DR), себестоимость — партия (HI), остаток — `applyDeltas` (BI),
 * фиатную сторону монеты — книга CR. Своя таблица проводок завела бы второго автора тех
 * же сумм, и первая же отмена чека разошлась бы с проводкой по нему.
 *
 * Три правила, которые нельзя трогать:
 * - **суммы разных валют не складываются** (CK, CL, EI, HI): проводка в валюте, отличной
 *   от валюты учёта, в итог не идёт и названа числом;
 * - **чего мы не знаем, того не проводим**: себестоимость не названа — списания запасов
 *   нет, фиатная сторона монеты не названа — проводки нет вовсе (правило BD, разбор CR);
 * - **кэшбэк проводкой не идёт**: начисления в проекте нет, кошелька платформы нет, и
 *   «вам начислено» было бы обещанием денег (BD, CK). Число стоит в сводке отчётности.
 */
import type { LedgerAccount, LedgerDocKind, LedgerGap } from "@/lib/accounting/accounts";
import { lineCost, type CostedLine } from "@/lib/warehouse/cost";

/** Одна проводка: дебет, кредит и сумма. Баланс документа — по построению. */
export type JournalPosting = {
  debit: LedgerAccount;
  credit: LedgerAccount;
  amount: number;
  currency: string;
  /** Чем проводка вызвана — подписывает строку на экране и в выгрузке. */
  reason: "revenue" | "tax" | "cogs" | "stock_in" | "stock_out" | "stock_adjust" | "crypto_in" | "crypto_out";
};

export type JournalRef = {
  saleId?: string;
  saleNumber?: number;
  movementId?: string;
  cryptoOpId?: string;
  productId?: string;
  productName?: string;
  txHash?: string;
};

export type JournalDoc = {
  /** Ключ строки: `sale:<id>`, `move:<id>`, `crypto:<id>`. */
  id: string;
  kind: LedgerDocKind;
  /** Номер документа для человека: `№ 12` у чека, короткий ключ у остальных. */
  number: string;
  at: Date;
  /** Валюта документа; `null` — документ без денег (перемещение склада). */
  currency: string | null;
  /** Сумма документа в его валюте; `null` — денег в документе нет. */
  amount: number | null;
  /** Вторая сторона или место: точка, склад, монета — строка для человека. */
  party: string | null;
  ref: JournalRef;
  postings: JournalPosting[];
  gaps: LedgerGap[];
};

export type AccountTotal = { account: LedgerAccount; debit: number; credit: number };

export type JournalSummary = {
  docs: JournalDoc[];
  /** Итоги по счетам в валюте учёта; `null` — валюта учёта не названа. */
  totals: AccountTotal[] | null;
  /** Валюта учёта, в которой посчитаны итоги. */
  currency: string | null;
  /** Документов, чья валюта не совпала с валютой учёта: в итог они не идут. */
  otherCurrencyDocs: number;
  /** Документов, где себестоимость известна не вся или не известна вовсе (HI). */
  costUnknownDocs: number;
  /** Крипто-операций без фиатной стороны. */
  fiatUnknownOps: number;
  /** Перемещений между складами: документы есть, проводок нет. */
  transferDocs: number;
  truncated: boolean;
};

/** Чек в том же виде, в каком его отдаёт выборка отчётности (слайс CL): один автор фактов. */
export type JournalSale = {
  id: string;
  number: number;
  createdAt: Date;
  currency: string;
  total: number;
  taxTotal?: number;
  status: "COMPLETED" | "CANCELLED";
  pointName: string | null;
  lines: readonly (CostedLine & { productId: string | null; name: string })[];
};

/** Движение склада с себестоимостью партии. */
export type JournalMovement = {
  id: string;
  kind: "RECEIPT" | "ISSUE" | "TRANSFER" | "ADJUST";
  status: "IN_TRANSIT" | "DONE" | "CANCELLED";
  qty: number;
  createdAt: Date;
  productId: string;
  productName: string;
  fromName: string | null;
  toName: string | null;
  /** Себестоимость партии, которую движение привезло или увезло (слайс HI). */
  unitCost: number | null;
  costCurrency: string | null;
  /** Расход по чеку кассы: запас списан себестоимостью продаж, второй раз не списываем. */
  saleId: string | null;
  saleNumber: number | null;
  /** Поставщик, если приход пришёл по заказу (слайс BI). */
  supplierName: string | null;
  note: string | null;
};

/** Операция криптоучёта (слайс CR) в том виде, в каком её отдаёт книга. */
export type JournalCryptoOp = {
  id: string;
  kind: "RECEIPT" | "CONVERSION" | "WITHDRAWAL";
  coin: string;
  amount: number;
  currency: string;
  fiatAmount: number | null;
  happenedAt: Date;
  txHash: string | null;
};

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function saleDoc(sale: JournalSale): JournalDoc {
  const cancelled = sale.status === "CANCELLED";
  // Сторно отменённого чека — те же проводки с обратным знаком: возврата денег в
  // проекте нет (CK), и единственный возврат, который у нас записан, — отмена целиком.
  const sign = cancelled ? -1 : 1;
  const tax = round2(sale.taxTotal ?? 0);
  const base = round2(sale.total - tax);
  const postings: JournalPosting[] = [];
  const gaps: LedgerGap[] = [];

  if (base !== 0) {
    postings.push({
      debit: "receivable",
      credit: "revenue",
      amount: round2(base * sign),
      currency: sale.currency,
      reason: "revenue",
    });
  }
  if (tax !== 0) {
    postings.push({
      debit: "receivable",
      credit: "taxPayable",
      amount: round2(tax * sign),
      currency: sale.currency,
      reason: "tax",
    });
  }

  let cost = 0;
  let unknown = 0;
  for (const line of sale.lines) {
    const value = lineCost(line, sale.currency);
    if (value === null) {
      // Себестоимость не названа или в другой валюте — списания запасов по этой строке
      // нет. Молча сложить остальные и назвать это себестоимостью продаж нельзя.
      unknown += 1;
      continue;
    }
    cost += value;
  }
  if (cost !== 0) {
    postings.push({
      debit: "cogs",
      credit: "inventory",
      amount: round2(cost * sign),
      currency: sale.currency,
      reason: "cogs",
    });
  }
  // Списали часть — своё слово: у чека себестоимость есть, просто неполная.
  if (unknown > 0) gaps.push(cost !== 0 ? "cost_unknown_lines" : "cost_unknown");

  return {
    id: `sale:${sale.id}`,
    kind: cancelled ? "SALE_CANCEL" : "SALE",
    number: `№ ${sale.number}`,
    at: sale.createdAt,
    currency: sale.currency,
    amount: round2(sale.total * sign),
    party: sale.pointName,
    ref: { saleId: sale.id, saleNumber: sale.number },
    postings,
    gaps,
  };
}

function movementDoc(move: JournalMovement): JournalDoc {
  const kind: LedgerDocKind =
    move.kind === "RECEIPT"
      ? "STOCK_IN"
      : move.kind === "TRANSFER"
        ? "STOCK_TRANSFER"
        : move.kind === "ADJUST"
          ? "STOCK_ADJUST"
          : "STOCK_OUT";

  const postings: JournalPosting[] = [];
  const gaps: LedgerGap[] = [];
  const value =
    move.unitCost === null || !move.costCurrency ? null : round2(Math.abs(move.qty) * move.unitCost);

  if (move.status === "CANCELLED") {
    // Отменённое движение гасит встречное, и проводку даёт оно: иначе запас ушёл бы дважды.
    gaps.push("cancelled");
  } else if (move.kind === "TRANSFER") {
    // Обе стороны — запасы: документ есть, учёт не меняется.
    gaps.push("transfer_no_effect");
  } else if (move.status !== "DONE") {
    // Приход в пути на складе ещё не лежит: проводку даёт приёмка.
    gaps.push("cancelled");
  } else if (value === null || value === 0) {
    gaps.push("cost_unknown");
  } else if (move.kind === "RECEIPT") {
    if (move.saleId) {
      // Возврат товара по отменённому чеку: его уже вернуло сторно самого чека
      // (проводка `cogs` с обратным знаком). Проведи его ещё раз — и запас вырастет
      // дважды, а поставщику появится долг, которого нет: товар вернул покупатель.
      // Найдено живым прогоном HJ.
      gaps.push("cogs_via_sale");
    } else {
      postings.push({
        debit: "inventory",
        credit: "payable",
        amount: value,
        currency: move.costCurrency as string,
        reason: "stock_in",
      });
    }
  } else if (move.kind === "ISSUE") {
    if (move.saleId) {
      // Расход по чеку уже учтён себестоимостью продаж (проводка `cogs` у самого чека).
      gaps.push("cogs_via_sale");
    } else {
      postings.push({
        debit: "inventoryDiff",
        credit: "inventory",
        amount: value,
        currency: move.costCurrency as string,
        reason: "stock_out",
      });
    }
  } else {
    // Поправка: излишек приходует запас, недостача его списывает.
    const surplus = move.qty > 0;
    postings.push({
      debit: surplus ? "inventory" : "inventoryDiff",
      credit: surplus ? "inventoryDiff" : "inventory",
      amount: value,
      currency: move.costCurrency as string,
      reason: "stock_adjust",
    });
  }

  const party =
    move.kind === "RECEIPT"
      ? (move.supplierName ?? move.toName)
      : move.kind === "ISSUE"
        ? move.fromName
        : [move.fromName, move.toName].filter(Boolean).join(" → ") || null;

  return {
    id: `move:${move.id}`,
    kind,
    number: move.id.slice(-6).toUpperCase(),
    at: move.createdAt,
    currency: value === null ? null : move.costCurrency,
    amount: value,
    party,
    ref: {
      movementId: move.id,
      productId: move.productId,
      productName: move.productName,
      ...(move.saleId ? { saleId: move.saleId } : {}),
      ...(move.saleNumber !== null ? { saleNumber: move.saleNumber } : {}),
    },
    postings,
    gaps,
  };
}

function cryptoDoc(op: JournalCryptoOp): JournalDoc {
  const kind: LedgerDocKind =
    op.kind === "RECEIPT" ? "CRYPTO_RECEIPT" : op.kind === "CONVERSION" ? "CRYPTO_CONVERSION" : "CRYPTO_WITHDRAWAL";
  const postings: JournalPosting[] = [];
  const gaps: LedgerGap[] = [];

  if (op.fiatAmount === null || op.fiatAmount === 0) {
    // Курс может быть неизвестен продавцу (перевод между своими кошельками) — тогда
    // операция проводки не даёт вовсе: ноль заявлял бы измерение, которого не было (CR).
    gaps.push("fiat_unknown");
  } else if (op.kind === "RECEIPT") {
    postings.push({
      debit: "cryptoAssets",
      credit: "receivable",
      amount: round2(op.fiatAmount),
      currency: op.currency,
      reason: "crypto_in",
    });
  } else {
    postings.push({
      debit: "cash",
      credit: "cryptoAssets",
      amount: round2(op.fiatAmount),
      currency: op.currency,
      reason: "crypto_out",
    });
  }

  return {
    id: `crypto:${op.id}`,
    kind,
    number: op.id.slice(-6).toUpperCase(),
    at: op.happenedAt,
    currency: op.fiatAmount === null ? null : op.currency,
    amount: op.fiatAmount,
    party: `${op.amount} ${op.coin}`,
    ref: { cryptoOpId: op.id, ...(op.txHash ? { txHash: op.txHash } : {}) },
    postings,
    gaps,
  };
}

/**
 * Собрать журнал за период. Порядок — по времени документа, новые первыми: так его
 * читает человек на экране; выгрузка переворачивает порядок сама.
 */
export function buildJournal(
  input: {
    sales: readonly JournalSale[];
    movements: readonly JournalMovement[];
    cryptoOps: readonly JournalCryptoOp[];
  },
  opts: { accountingCurrency: string | null; truncated?: boolean },
): JournalSummary {
  const docs: JournalDoc[] = [
    ...input.sales.map(saleDoc),
    ...input.movements.map(movementDoc),
    ...input.cryptoOps.map(cryptoDoc),
  ].sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id));

  const currency = opts.accountingCurrency;
  const byAccount = new Map<LedgerAccount, { debit: number; credit: number }>();
  let otherCurrencyDocs = 0;
  let costUnknownDocs = 0;
  let fiatUnknownOps = 0;
  let transferDocs = 0;

  for (const doc of docs) {
    if (doc.gaps.includes("transfer_no_effect")) transferDocs += 1;
    if (doc.gaps.includes("fiat_unknown")) fiatUnknownOps += 1;
    if (doc.gaps.includes("cost_unknown") || doc.gaps.includes("cost_unknown_lines")) costUnknownDocs += 1;
    if (doc.postings.length === 0) continue;
    if (!currency) continue;
    if (doc.currency !== currency) {
      // Валюта учёта названа — значит «в другой валюте» это утверждение. Не названа —
      // утверждать нечего, и число не считается вовсе (поймано живым прогоном).
      if (doc.currency) otherCurrencyDocs += 1;
      continue;
    }
    for (const posting of doc.postings) {
      const debit = byAccount.get(posting.debit) ?? { debit: 0, credit: 0 };
      debit.debit = round2(debit.debit + posting.amount);
      byAccount.set(posting.debit, debit);
      const credit = byAccount.get(posting.credit) ?? { debit: 0, credit: 0 };
      credit.credit = round2(credit.credit + posting.amount);
      byAccount.set(posting.credit, credit);
    }
  }

  const totals = currency
    ? [...byAccount.entries()]
        .map(([account, sums]) => ({ account, debit: sums.debit, credit: sums.credit }))
        .filter((row) => row.debit !== 0 || row.credit !== 0)
        .sort((a, b) => a.account.localeCompare(b.account))
    : null;

  return {
    docs,
    totals,
    currency,
    otherCurrencyDocs,
    costUnknownDocs,
    fiatUnknownOps,
    transferDocs,
    truncated: Boolean(opts.truncated),
  };
}
