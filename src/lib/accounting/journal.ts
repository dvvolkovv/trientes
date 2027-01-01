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
import { writeOffLedger } from "@/lib/warehouse/write-off";
import type { LedgerAccount, LedgerDocKind, LedgerGap } from "@/lib/accounting/accounts";
import { lineCost, lineNet, type CostedLine } from "@/lib/warehouse/cost";

/** Одна проводка: дебет, кредит и сумма. Баланс документа — по построению. */
export type JournalPosting = {
  debit: LedgerAccount;
  credit: LedgerAccount;
  amount: number;
  currency: string;
  /** Чем проводка вызвана — подписывает строку на экране и в выгрузке. */
  reason:
    | "revenue"
    | "tax"
    | "cogs"
    | "stock_in"
    | "stock_out"
    | "stock_adjust"
    | "write_off"
    | "return_supplier"
    | "crypto_in"
    | "crypto_out"
    | "cert_issue"
    | "cert_redeem"
    | "cert_cancel";
  /**
   * Разбивка проводки налога по ставкам (слайс KS): ставка, база и налог строк чека.
   * Есть, только когда налог по ставкам сходится с итогом чека; Trientes Books кладёт
   * её в строки налога, и сводка НДС делит оборот по ставкам.
   */
  taxRates?: { percent: number; base: number; tax: number }[];
};

export type JournalRef = {
  saleId?: string;
  saleNumber?: number;
  movementId?: string;
  cryptoOpId?: string;
  certificateId?: string;
  certificateNumber?: number;
  productId?: string;
  productName?: string;
  txHash?: string;
  /** Точка продажи: Trientes Books заводит её аналитикой и кладёт на строки (слайс KU). */
  pointId?: string;
  /** Монета и её количество у крипто-операции: учёт в монете ведёт Trientes Books (KF). */
  coin?: string;
  coinAmount?: number;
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
  pointId?: string | null;
  lines: readonly (CostedLine & { productId: string | null; name: string; taxPercent?: number | null })[];
  /**
   * Сколько этого чека погашено подарочным сертификатом (слайс IU): расчёт с покупателем
   * закрыт обязательством магазина, а не деньгами.
   */
  certificateAmount?: number;
};

/** Подарочный сертификат в журнале (слайс IU). */
export type JournalCertificate = {
  id: string;
  number: number;
  createdAt: Date;
  currency: string;
  amount: number;
  /** Отмена в этом периоде: дата и остаток, который магазин вернул вне платформы. */
  cancelledAt: Date | null;
  cancelledBalance: number | null;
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
  /** Акт списания (слайс JQ): проводку решает его состояние. */
  writeOff?: {
    id: string;
    number: number;
    status: "PENDING" | "DONE" | "REJECTED";
    reason: string;
    unitCost: number | null;
    costCurrency: string | null;
    supplierName: string | null;
  } | null;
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

/**
 * Отменённый чек — **два** документа: сама продажа своей датой и её сторно. Одно сторно
 * без продажи (как было до слайса IU) давало чеку выручку со знаком минус вместо нуля:
 * исходной проводки в журнале не было, а обратная была. Найдено живым прогоном IU.
 */
function saleDocs(sale: JournalSale): JournalDoc[] {
  if (sale.status !== "CANCELLED") return [saleDoc(sale, false)];
  return [saleDoc(sale, false), saleDoc(sale, true)];
}

/**
 * Налог чека по ставкам из снимков строк (DR). Строка без ставки или сумма, не сошедшаяся
 * с итогом налога, делает разбивку неизвестной целиком: часть ставок была бы неправдой о
 * налоге чека.
 */
export function taxRatesOf(sale: JournalSale, taxTotal: number): { percent: number; base: number; tax: number }[] | null {
  const by = new Map<number, { percent: number; base: number; tax: number }>();
  for (const l of sale.lines) {
    const tax = l.taxAmount ?? 0;
    if (tax === 0) continue;
    if (l.taxPercent === null || l.taxPercent === undefined) return null;
    const g = by.get(l.taxPercent) ?? { percent: l.taxPercent, base: 0, tax: 0 };
    g.tax = round2(g.tax + tax);
    g.base = round2(g.base + lineNet(l));
    by.set(l.taxPercent, g);
  }
  const rows = [...by.values()].sort((a, b) => b.percent - a.percent);
  const total = round2(rows.reduce((a, r) => a + r.tax, 0));
  return rows.length && total === round2(taxTotal) ? rows : null;
}

function saleDoc(sale: JournalSale, cancelled: boolean): JournalDoc {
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
    const rates = taxRatesOf(sale, tax);
    postings.push({
      debit: "receivable",
      credit: "taxPayable",
      amount: round2(tax * sign),
      currency: sale.currency,
      reason: "tax",
      ...(rates ? { taxRates: rates.map((r) => ({ percent: r.percent, base: round2(r.base * sign), tax: round2(r.tax * sign) })) } : {}),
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

  // Часть чека погашена сертификатом (слайс IU): обязательство магазина гасит расчёт с
  // покупателем на эту сумму. Сторно отменённого чека возвращает её туда же.
  const cert = round2(sale.certificateAmount ?? 0);
  if (cert !== 0) {
    postings.push({
      debit: "giftCertificates",
      credit: "receivable",
      amount: round2(cert * sign),
      currency: sale.currency,
      reason: "cert_redeem",
    });
  }

  return {
    id: cancelled ? `sale:${sale.id}:cancel` : `sale:${sale.id}`,
    kind: cancelled ? "SALE_CANCEL" : "SALE",
    number: `№ ${sale.number}`,
    // Сторно — датой самого чека: так его держит охранник закрытого месяца (HO).
    at: sale.createdAt,
    currency: sale.currency,
    amount: round2(sale.total * sign),
    party: sale.pointName,
    ref: { saleId: sale.id, saleNumber: sale.number, ...(sale.pointId ? { pointId: sale.pointId } : {}) },
    postings,
    gaps,
  };
}

function writeOffDoc(move: JournalMovement): JournalDoc {
  const w = move.writeOff!;
  const returned = move.kind === "RECEIPT";
  const unitCost = w.unitCost ?? move.unitCost;
  const currency = w.costCurrency ?? move.costCurrency;
  const value = unitCost === null || !currency ? null : round2(Math.abs(move.qty) * unitCost);
  const postings: JournalPosting[] = [];
  const gaps: LedgerGap[] = [];
  const ledger = writeOffLedger({ status: w.status, reason: w.reason });
  if (returned || ledger.kind === "returned") {
    gaps.push("write_off_returned");
  } else if (ledger.kind === "pending") {
    gaps.push("write_off_pending");
  } else if (value === null || value === 0) {
    gaps.push("cost_unknown");
  } else {
    postings.push({
      debit: ledger.kind === "supplier" ? "payable" : "inventoryDiff",
      credit: "inventory",
      amount: value,
      currency: currency as string,
      reason: ledger.kind === "supplier" ? "return_supplier" : "write_off",
    });
  }
  return {
    id: `move:${move.id}`,
    kind: returned ? "WRITE_OFF_RETURN" : "WRITE_OFF",
    number: `№ ${w.number}`,
    at: move.createdAt,
    currency: value === null ? null : currency,
    amount: value,
    party: w.reason === "return_supplier" ? (w.supplierName ?? move.fromName) : (move.fromName ?? move.toName),
    ref: { movementId: move.id, productId: move.productId, productName: move.productName },
    postings,
    gaps,
  };
}

function movementDoc(move: JournalMovement): JournalDoc {
  if (move.writeOff) return writeOffDoc(move);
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
    ref: { cryptoOpId: op.id, coin: op.coin, coinAmount: op.amount, ...(op.txHash ? { txHash: op.txHash } : {}) },
    postings,
    gaps,
  };
}

/**
 * Выпуск сертификата: деньги получены (расчёт с покупателем), выручки нет — есть
 * обязательство. Отмена — отдельный документ своей датой: остаток вернули вне платформы.
 * НДС при выпуске не выделяем: как облагается сертификат, решает консультант страны.
 */
function certificateDocs(c: JournalCertificate, from: Date, to: Date): JournalDoc[] {
  const out: JournalDoc[] = [];
  const ref = { certificateId: c.id, certificateNumber: c.number };
  if (c.createdAt >= from && c.createdAt < to) {
    out.push({
      id: `cert:${c.id}`,
      kind: "CERT_ISSUE",
      number: `№ ${c.number}`,
      at: c.createdAt,
      currency: c.currency,
      amount: round2(c.amount),
      party: null,
      ref,
      postings: [
        { debit: "receivable", credit: "giftCertificates", amount: round2(c.amount), currency: c.currency, reason: "cert_issue" },
      ],
      gaps: [],
    });
  }
  if (c.cancelledAt && c.cancelledAt >= from && c.cancelledAt < to && (c.cancelledBalance ?? 0) > 0) {
    const value = round2(c.cancelledBalance ?? 0);
    out.push({
      id: `cert-cancel:${c.id}`,
      kind: "CERT_CANCEL",
      number: `№ ${c.number}`,
      at: c.cancelledAt,
      currency: c.currency,
      amount: value,
      party: null,
      ref,
      postings: [
        { debit: "giftCertificates", credit: "receivable", amount: value, currency: c.currency, reason: "cert_cancel" },
      ],
      gaps: [],
    });
  }
  return out;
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
    certificates?: readonly JournalCertificate[];
  },
  opts: { accountingCurrency: string | null; truncated?: boolean; from?: Date; to?: Date },
): JournalSummary {
  const docs: JournalDoc[] = [
    ...input.sales.flatMap(saleDocs),
    ...input.movements.map(movementDoc),
    ...input.cryptoOps.map(cryptoDoc),
    ...(input.certificates ?? []).flatMap((c) =>
      certificateDocs(c, opts.from ?? new Date(0), opts.to ?? new Date(8.64e15)),
    ),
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
