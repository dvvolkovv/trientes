/**
 * Документ журнала HJ → проводка Trientes Books (слайс KF). Чистые правила, без сети.
 *
 * Журнал сайта остаётся автором чисел: он считает проводки из фактов (чек, движение,
 * операция криптоучёта, сертификат), а сюда передаётся уже готовый документ. Второго
 * способа посчитать выручку или себестоимость по ту сторону API нет — иначе месяц
 * параллельной сверки сравнивал бы две разные арифметики, а не две записи одного.
 *
 * Правила:
 * - **валюта документа — валюта учёта**, иначе документ не идёт: журнал сайта такие
 *   суммы в итог не складывает и не пересчитывает (CK, CL, EI), и сервис учёта не
 *   должен получать курс, которого никто не называл;
 * - **сторно журнала — отрицательная сумма**, а у проводки сервиса сумма всегда
 *   положительна: минус переводится сменой сторон;
 * - **монету сервис ведёт в монете**: строка счёта «криптоактивы» уходит на кошелёк
 *   монеты количеством монет, а оценка в валюте учёта — та фиатная сумма, которую
 *   назвал продавец (CR). Не знаем количества — документа нет, а не догадка;
 * - **«денежные средства» журнала — банковский счёт** в валюте учёта: журнал не знает,
 *   касса это или банк, а банк — честное умолчание для фиатной стороны вывода.
 */
import type { JournalDoc, AccountTotal } from "@/lib/accounting/journal";
import type { LedgerAccount, LedgerDocKind } from "@/lib/accounting/accounts";

/** Счёт журнала → ключ универсального плана сервиса. Деньги — денежными счетами. */
export const BOOKS_ACCOUNT_KEY: Record<Exclude<LedgerAccount, "cash" | "cryptoAssets">, string> = {
  receivable: "receivables",
  revenue: "sales",
  taxPayable: "vat_output",
  inventory: "inventory",
  cogs: "cogs",
  payable: "payables",
  inventoryDiff: "shortages",
  giftCertificates: "gift_cards",
};

/** Для сверки денежные счета считаются группой плана, под которую их кладёт сервис. */
export const BOOKS_RECONCILE_KEY: Record<LedgerAccount, string> = {
  ...BOOKS_ACCOUNT_KEY,
  cash: "bank",
  cryptoAssets: "crypto",
};

export const COIN_DECIMALS = 8;

export type BooksLine = {
  accountKey?: string;
  moneyAccount?: string;
  side: "D" | "C";
  amount: string;
  baseAmount?: string;
  memo?: string;
  /** Ставка и база строки налога (слайс KS): сервис делит по ним сводку НДС. */
  taxRate?: string;
  taxBase?: string;
};

export type BooksEntryBody = {
  date: string;
  memo: string;
  externalId: string;
  docRef: { kind: string; id: string };
  dimensions?: string[];
  lines: BooksLine[];
};

export type MapSkip =
  | "no_postings"
  | "other_currency"
  | "coin_unknown"
  | "bank_missing"
  | "wallet_missing";

export type MapCtx = {
  baseCurrency: string;
  /** Денежный счёт фиатной стороны (банк) в валюте учёта. */
  bankId: string | null;
  /** Кошелёк монеты по коду монеты. */
  walletOf: (coin: string) => string | null;
  /** Язык учёта организации: на нём пишется описание проводки. */
  locale?: string;
  /** Аналитика «точка» сервиса по номеру точки Trientes (слайс KU); нет — без аналитики. */
  pointDimOf?: (pointId: string) => string | null;
};

/** Код аналитики точки в сервисе: номер точки Trientes, узнаётся при каждом прогоне. */
export const pointDimCode = (pointId: string) => `tp-${pointId}`;

export const externalIdOf = (doc: Pick<JournalDoc, "id">) => `hj:${doc.id}`;

export function fiatDecimals(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** Число монет строкой без экспоненты и хвостовых нулей: `1e-7` сервис не разберёт. */
export function coinString(v: number, decimals = COIN_DECIMALS): string {
  const s = Math.abs(v).toFixed(decimals);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

/** Монеты, которые документ проводит через кошелёк: им нужен кошелёк заранее. */
export function coinsOf(doc: JournalDoc): string[] {
  return doc.postings.some((p) => p.debit === "cryptoAssets" || p.credit === "cryptoAssets") && doc.ref.coin
    ? [doc.ref.coin.toUpperCase()]
    : [];
}

export function needsBank(doc: JournalDoc): boolean {
  return doc.postings.some((p) => p.debit === "cash" || p.credit === "cash");
}

/**
 * Описание проводки словами на языке учёта организации (слайс KG): в панели клиента
 * код `SALE_CANCEL № 3` читался бы как служебная запись. Описание входит в отпечаток тела,
 * поэтому язык берётся у организации и не меняется от прогона к прогону.
 */
const MEMO: Record<LedgerDocKind, { en: string; ru: string }> = {
  SALE: { en: "Sale", ru: "Продажа" },
  SALE_CANCEL: { en: "Sale cancelled", ru: "Отмена продажи" },
  STOCK_IN: { en: "Stock received", ru: "Приход товара" },
  STOCK_OUT: { en: "Stock issued", ru: "Расход товара" },
  STOCK_ADJUST: { en: "Stock adjustment", ru: "Поправка остатка" },
  STOCK_TRANSFER: { en: "Stock transfer", ru: "Перемещение товара" },
  CRYPTO_RECEIPT: { en: "Coin received", ru: "Поступление монеты" },
  CRYPTO_CONVERSION: { en: "Coin converted", ru: "Конвертация монеты" },
  CRYPTO_WITHDRAWAL: { en: "Coin withdrawn", ru: "Вывод монеты" },
  CERT_ISSUE: { en: "Gift certificate sold", ru: "Продажа подарочного сертификата" },
  CERT_CANCEL: { en: "Gift certificate cancelled", ru: "Отмена подарочного сертификата" },
  WRITE_OFF: { en: "Write-off", ru: "Списание" },
  WRITE_OFF_RETURN: { en: "Return to supplier", ru: "Возврат поставщику" },
};

export function memoOf(kind: LedgerDocKind, number: string, locale: string): string {
  const w = MEMO[kind];
  const word = w ? (locale === "ru" ? w.ru : w.en) : kind;
  return number ? `${word} № ${number.replace(/^№\s*/, "")}` : word;
}

export function mapDoc(doc: JournalDoc, ctx: MapCtx): BooksEntryBody | { skip: MapSkip } {
  const postings = doc.postings.filter((p) => p.amount !== 0);
  if (postings.length === 0) return { skip: "no_postings" };
  if (doc.currency !== ctx.baseCurrency || postings.some((p) => p.currency !== ctx.baseCurrency)) {
    return { skip: "other_currency" };
  }
  const dp = fiatDecimals(ctx.baseCurrency);
  const lines: BooksLine[] = [];

  function side(account: LedgerAccount, s: "D" | "C", fiat: number): BooksLine | MapSkip {
    const amount = fiat.toFixed(dp);
    if (account === "cash") {
      if (!ctx.bankId) return "bank_missing";
      return { moneyAccount: ctx.bankId, side: s, amount };
    }
    if (account === "cryptoAssets") {
      const coin = doc.ref.coin?.toUpperCase();
      const qty = doc.ref.coinAmount;
      if (!coin || qty == null || !(Math.abs(qty) > 0)) return "coin_unknown";
      const wallet = ctx.walletOf(coin);
      if (!wallet) return "wallet_missing";
      return { moneyAccount: wallet, side: s, amount: coinString(qty), baseAmount: amount };
    }
    return { accountKey: BOOKS_ACCOUNT_KEY[account], side: s, amount };
  }

  for (const p of postings) {
    // Сторно журнала — минус; у сервиса сумма положительна, а сторона меняется.
    const neg = p.amount < 0;
    const fiat = Math.abs(p.amount);
    const d = side(p.debit, neg ? "C" : "D", fiat);
    const c = side(p.credit, neg ? "D" : "C", fiat);
    if (typeof d === "string") return { skip: d };
    if (typeof c === "string") return { skip: c };
    const split = p.credit === "taxPayable" && p.taxRates?.length ? taxLines(c, p.taxRates, dp) : null;
    lines.push(d, ...(split ?? [c]));
  }

  const dim = doc.ref.pointId ? ctx.pointDimOf?.(doc.ref.pointId) ?? null : null;
  return {
    date: doc.at.toISOString().slice(0, 10),
    memo: memoOf(doc.kind, doc.number, ctx.locale ?? "en").slice(0, 500),
    externalId: externalIdOf(doc),
    docRef: { kind: doc.kind, id: doc.id },
    ...(dim ? { dimensions: [dim] } : {}),
    lines,
  };
}

/**
 * Строка налога делится по ставкам; суммы — по модулю, сторона — та же, что у строки
 * налога (сторно уже сменило её). Не сошлось до цента — строка остаётся одна, без ставки.
 */
export function taxLines(line: BooksLine, rates: readonly { percent: number; base: number; tax: number }[], dp: number): BooksLine[] | null {
  const total = rates.reduce((a, r) => a + Math.abs(r.tax), 0);
  if (Math.abs(total - Number(line.amount)) >= 0.5 * 10 ** -dp) return null;
  return rates.map((r) => ({
    ...line,
    amount: Math.abs(r.tax).toFixed(dp),
    taxRate: String(r.percent),
    taxBase: Math.abs(r.base).toFixed(dp),
  }));
}

/**
 * Реквизиты карточки предприятия → реквизиты организации в сервисе (слайс KT). Улица и
 * дом — одной строкой, как их пишут на конверте. Пустое — пустое: источник стирает только
 * своё поле, а своё организации не тронет.
 */
export function requisitesOf(c: {
  legalName?: string | null; registrationNumber?: string | null; taxNumber?: string | null;
  street?: string | null; houseNumber?: string | null; postalCode?: string | null; city?: string | null;
}) {
  const v = (x: string | null | undefined) => x?.trim() || null;
  const street = [v(c.street), v(c.houseNumber)].filter(Boolean).join(" ") || null;
  return {
    legalName: v(c.legalName), registrationNumber: v(c.registrationNumber), taxNumber: v(c.taxNumber),
    street, postalCode: v(c.postalCode), city: v(c.city),
  };
}

export type TbRow = { system_key: string | null; debit: string; credit: string };
export type ReconcileDiff = { key: string; journal: number; books: number };

/**
 * Сверка периода: сальдо оборотов (дебет минус кредит) по каждому счёту журнала против
 * того же счёта ведомости сервиса. Сальдо, а не обороты: сторно журнала пишет минус, а
 * сервис — обратную сторону, и обороты разошлись бы при совпадающем итоге.
 */
export function reconcile(totals: readonly AccountTotal[], tb: readonly TbRow[]): ReconcileDiff[] {
  const journal = new Map<string, number>();
  for (const t of totals) {
    const k = BOOKS_RECONCILE_KEY[t.account];
    journal.set(k, (journal.get(k) ?? 0) + t.debit - t.credit);
  }
  const books = new Map<string, number>();
  for (const r of tb) if (r.system_key) books.set(r.system_key, Number(r.debit) - Number(r.credit));
  const out: ReconcileDiff[] = [];
  for (const key of new Set(Object.values(BOOKS_RECONCILE_KEY))) {
    const j = Math.round((journal.get(key) ?? 0) * 100) / 100;
    const b = Math.round((books.get(key) ?? 0) * 100) / 100;
    if (Math.abs(j - b) >= 0.005) out.push({ key, journal: j, books: b });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

/** Виды деятельности предприятия → профили сервиса учёта. */
export function booksProfiles(activities: readonly string[]): string[] {
  const map: Record<string, string> = {
    goods: "trade",
    services: "services",
    classes: "services",
    lodging: "services",
    food: "food",
    manufacturing: "manufacturing",
  };
  return [...new Set(activities.flatMap((a) => (map[a] ? [map[a]] : [])))];
}
