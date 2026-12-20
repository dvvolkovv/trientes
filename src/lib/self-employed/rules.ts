/**
 * Личная бухгалтерия самозанятого — чистые правила, без Prisma (слайс HM).
 * Спека `docs/superpowers/specs/2026-12-20-self-employed-accounting-design.md`.
 *
 * **Одни правила с бухгалтерией предприятия, своя таблица.** Валюты, выделение налога и
 * разбор сумм берутся импортом (`OFFER_CURRENCIES`, `parseAmount`, `splitGross`,
 * `parseTaxPercent`), а не переписываются рядом: второй набор тех же чисел разошёлся бы с
 * первым (болезнь AU). Своя строка документа нужна потому, что `Sale` несёт склад,
 * партии, кэшбэк и акции, которых у заказа услуги нет вовсе.
 *
 * **Платежа платформа не наблюдает.** Способ, монета, курс и хеш — заявление мастера
 * (дословно CK и CR), и каждое место на экране, где по ТЗ стоят деньги, говорит это
 * словами.
 */

import { OFFER_CURRENCIES, parseAmount } from "@/lib/products/offers-rules";
import { parseTaxPercent, splitGross, type TaxRegime } from "@/lib/tax/vat";
import { checkAddress, checkTxHash, type AddressCheck } from "@/lib/crypto-ledger/address";
// Сумма в монете и курс читаются тем же разбором, что книга криптоучёта (CR): у фиатной
// суммы два знака после запятой, у монеты восемь, и общий разбор отверг бы 0,0011 BTC.
import { parseCoinAmount } from "@/lib/crypto-ledger/rules";

export const SELF_EMPLOYED_DOC_KINDS = ["INVOICE", "RECEIPT"] as const;
export type SelfEmployedDocKind = (typeof SELF_EMPLOYED_DOC_KINDS)[number];

/**
 * Способы оплаты — тот же набор слов, что у кассы (CK): наличные, карта, перевод,
 * криптовалюта. Пятого не заводим — за ним не стоит ни одного действия (правило BE).
 */
export const SELF_EMPLOYED_PAY_METHODS = ["CASH", "CARD", "TRANSFER", "CRYPTO"] as const;
export type SelfEmployedPayMethod = (typeof SELF_EMPLOYED_PAY_METHODS)[number];

/**
 * Категории расхода — реестр в коде: ключу нужны слова на тринадцати языках, а строка из
 * базы вышла бы на экран пустой (развилка DX).
 */
export const EXPENSE_CATEGORIES = ["materials", "fuel", "tools", "fees", "rent", "other"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const REQUISITES_MAX = 600;
export const TAX_NUMBER_MAX = 40;
export const DOC_NOTE_MAX = 600;
export const EXPENSE_NOTE_MAX = 300;
/** Расходов в сутки: счёт до работы (приём BC). */
export const DAILY_EXPENSES = 50;
/** Фотография чека — тот же потолок, что у вложений дела (AO). */
export const EXPENSE_PHOTO_MAX_BYTES = 8 * 1024 * 1024;

export function isPayMethod(value: string): value is SelfEmployedPayMethod {
  return (SELF_EMPLOYED_PAY_METHODS as readonly string[]).includes(value);
}

export function isExpenseCategory(value: string): value is ExpenseCategory {
  return (EXPENSE_CATEGORIES as readonly string[]).includes(value);
}

function cleanText(raw: string | null | undefined, max: number): string | null {
  const text = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.slice(0, max);
}

/** Многострочное поле (реквизиты): переносы строк в нём значимы. */
function cleanBlock(raw: string | null | undefined, max: number): string | null {
  const text = (raw ?? "").replace(/[ \t]+/g, " ").replace(/\r/g, "").trim();
  if (!text) return null;
  return text.slice(0, max);
}

// ---------------------------------------------------------------------------
// Настройка бухгалтерии

export type AccountInput = {
  currency: string;
  countryCode: string;
  taxNumber: string;
  taxRegime: string;
  taxPercent: string;
  requisites: string;
  payoutCoin: string;
  payoutAddress: string;
};

export type AccountValue = {
  currency: string;
  countryCode: string | null;
  taxNumber: string | null;
  taxRegime: TaxRegime;
  taxPercent: number | null;
  requisites: string | null;
  payoutCoin: string | null;
  payoutAddress: string | null;
  addressCheck: AddressCheck | null;
};

export type AccountReason =
  | "currency_invalid"
  | "country_invalid"
  | "tax_number_invalid"
  | "regime_invalid"
  | "tax_percent_invalid"
  | "payout_pair"
  | "payout_address_invalid";

/**
 * Разбор настройки. Валюта учёта обязательна: без неё итог отчёта — число неизвестно в
 * чём (правила CK, CL, EI). Монета и адрес кошелька — **пара или ничего**: адрес без
 * монеты не проверить даже человеку (приём EI о цене и валюте).
 */
export function validateAccount(
  input: AccountInput,
): { ok: true; value: AccountValue } | { ok: false; reason: AccountReason } {
  const currency = input.currency.trim().toUpperCase();
  if (!(OFFER_CURRENCIES as readonly string[]).includes(currency)) return { ok: false, reason: "currency_invalid" };

  const countryRaw = input.countryCode.trim().toUpperCase();
  if (countryRaw && !/^[A-Z]{2}$/.test(countryRaw)) return { ok: false, reason: "country_invalid" };

  const taxNumber = cleanText(input.taxNumber, TAX_NUMBER_MAX);
  if (taxNumber && (taxNumber.length < 2 || /[<>|]/.test(taxNumber) || /https?:\/\//i.test(taxNumber))) {
    return { ok: false, reason: "tax_number_invalid" };
  }

  const regime = input.taxRegime.trim().toUpperCase();
  if (regime !== "UNSPECIFIED" && regime !== "VAT" && regime !== "NOT_VAT") return { ok: false, reason: "regime_invalid" };

  const percent = parseTaxPercent(input.taxPercent);
  if (!percent.ok) return { ok: false, reason: "tax_percent_invalid" };

  const payoutCoin = input.payoutCoin.trim().toUpperCase();
  const payoutAddressRaw = input.payoutAddress.trim();
  if (Boolean(payoutCoin) !== Boolean(payoutAddressRaw)) return { ok: false, reason: "payout_pair" };

  let addressCheck: AddressCheck | null = null;
  if (payoutCoin && payoutAddressRaw) {
    addressCheck = checkAddress(payoutAddressRaw, payoutCoin);
    if (!addressCheck.ok) return { ok: false, reason: "payout_address_invalid" };
  }

  return {
    ok: true,
    value: {
      currency,
      countryCode: countryRaw || null,
      taxNumber,
      taxRegime: regime as TaxRegime,
      taxPercent: percent.value,
      requisites: cleanBlock(input.requisites, REQUISITES_MAX),
      payoutCoin: payoutCoin || null,
      payoutAddress: payoutAddressRaw || null,
      addressCheck,
    },
  };
}

// ---------------------------------------------------------------------------
// Счёт и чек

/** Строка документа — снимок строки сметы. Итог считает сервер, а не браузер. */
export type DocLine = { name: string; qty: number; unit: string; price: number; sum: number };

export type DocInput = {
  kind: string;
  note: string;
  payMethod: string;
  payCoin: string;
  payAmount: string;
  payRate: string;
  payTxHash: string;
};

export type DocValue = {
  kind: SelfEmployedDocKind;
  note: string | null;
  payMethod: SelfEmployedPayMethod | null;
  payCoin: string | null;
  payAmount: number | null;
  payRate: number | null;
  payTxHash: string | null;
};

export type DocReason =
  | "kind_invalid"
  | "pay_method_required"
  | "pay_method_invalid"
  | "pay_coin_required"
  | "pay_amount_invalid"
  | "pay_rate_invalid"
  | "pay_hash_invalid"
  | "pay_on_invoice";

/**
 * Разбор документа. У чека способ оплаты обязателен: чек говорит «деньги получены», и
 * «получены неизвестно как» утверждением не является. У счёта фактов платежа нет вовсе —
 * он выставляется до оплаты (`pay_on_invoice`, правило BI «обманка хуже отказа»).
 */
export function validateDoc(input: DocInput): { ok: true; value: DocValue } | { ok: false; reason: DocReason } {
  const kind = input.kind.trim().toUpperCase();
  if (kind !== "INVOICE" && kind !== "RECEIPT") return { ok: false, reason: "kind_invalid" };
  const note = cleanBlock(input.note, DOC_NOTE_MAX);

  if (kind === "INVOICE") {
    if (input.payMethod.trim() || input.payCoin.trim() || input.payAmount.trim() || input.payTxHash.trim()) {
      return { ok: false, reason: "pay_on_invoice" };
    }
    return {
      ok: true,
      value: { kind, note, payMethod: null, payCoin: null, payAmount: null, payRate: null, payTxHash: null },
    };
  }

  const methodRaw = input.payMethod.trim().toUpperCase();
  if (!methodRaw) return { ok: false, reason: "pay_method_required" };
  if (!isPayMethod(methodRaw)) return { ok: false, reason: "pay_method_invalid" };

  if (methodRaw !== "CRYPTO") {
    return {
      ok: true,
      value: { kind, note, payMethod: methodRaw, payCoin: null, payAmount: null, payRate: null, payTxHash: null },
    };
  }

  const coin = input.payCoin.trim().toUpperCase();
  if (!coin || coin.length > 12 || !/^[A-Z0-9.]+$/.test(coin)) return { ok: false, reason: "pay_coin_required" };

  const amountRaw = input.payAmount.trim();
  const amount = amountRaw ? parseCoinAmount(amountRaw) : null;
  if (!amountRaw || amount === null || amount <= 0) return { ok: false, reason: "pay_amount_invalid" };

  const rateRaw = input.payRate.trim();
  let rate: number | null = null;
  if (rateRaw) {
    rate = parseCoinAmount(rateRaw);
    if (rate === null || rate <= 0) return { ok: false, reason: "pay_rate_invalid" };
  }

  const hashRaw = input.payTxHash.trim();
  let hash: string | null = null;
  if (hashRaw) {
    const checked = checkTxHash(hashRaw);
    if (!checked.ok) return { ok: false, reason: "pay_hash_invalid" };
    hash = checked.value;
  }

  return {
    ok: true,
    value: { kind, note, payMethod: "CRYPTO", payCoin: coin, payAmount: amount, payRate: rate, payTxHash: hash },
  };
}

/**
 * Налог документа. Режим сильнее ставки (дословно `effectiveTaxPercent` в DR), и выделяем
 * его **из** суммы: смета согласована на эту сумму, и добавить налог сверху значило бы
 * взять с заказчика больше подписанного.
 */
export function docTax(
  total: number,
  percent: number | null,
  regime: TaxRegime,
): { percent: number | null; tax: number | null } {
  if (regime !== "VAT" || percent === null || percent <= 0) return { percent: null, tax: null };
  const { tax } = splitGross(total, percent);
  return { percent, tax };
}

// ---------------------------------------------------------------------------
// Расходы

export type ExpenseInput = {
  day: string;
  category: string;
  amount: string;
  currency: string;
  note: string;
  orderId: string;
};
export type ExpenseValue = {
  day: string;
  category: ExpenseCategory;
  amount: number;
  currency: string;
  note: string | null;
  orderId: string | null;
};
export type ExpenseReason = "day_invalid" | "category_invalid" | "amount_invalid" | "currency_invalid";

export function validateExpense(
  input: ExpenseInput,
  today: string,
): { ok: true; value: ExpenseValue } | { ok: false; reason: ExpenseReason } {
  const day = input.day.trim();
  // День в будущем расходом не является: чека из завтрашнего дня не существует.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) return { ok: false, reason: "day_invalid" };

  const category = input.category.trim();
  if (!isExpenseCategory(category)) return { ok: false, reason: "category_invalid" };

  const amount = parseAmount(input.amount.trim());
  if (amount === null || amount <= 0) return { ok: false, reason: "amount_invalid" };

  const currency = input.currency.trim().toUpperCase();
  if (!(OFFER_CURRENCIES as readonly string[]).includes(currency)) return { ok: false, reason: "currency_invalid" };

  return {
    ok: true,
    value: {
      day,
      category,
      amount,
      currency,
      note: cleanText(input.note, EXPENSE_NOTE_MAX),
      orderId: input.orderId.trim() || null,
    },
  };
}

// ---------------------------------------------------------------------------
// Какие заказы готовы к документам

export type OrderDocState = {
  /** Заказ взят от имени предприятия — в личную бухгалтерию он не идёт вовсе (ТЗ). */
  companyOrder: boolean;
  /** Итог подписанных смет; нет ни одной — счёт выставлять не на что. */
  signedTotal: number | null;
  currency: string | null;
  actSigned: boolean;
  hasInvoice: boolean;
  hasReceipt: boolean;
};

export type DocBlocker = "company_order" | "no_quote" | "no_act" | "already_issued" | null;

/**
 * Можно ли выставить бумагу. Счёт — по подписанной смете, чек — по подписанному акту:
 * «оплачено» до приёмки работы утверждением не является. Второй живой бумаги того же
 * вида не бывает: два счёта по одному заказу — спор двух чисел об одном (правило CV).
 */
export function docBlocker(kind: SelfEmployedDocKind, state: OrderDocState): DocBlocker {
  if (state.companyOrder) return "company_order";
  if (state.signedTotal === null || state.currency === null) return "no_quote";
  if (kind === "RECEIPT" && !state.actSigned) return "no_act";
  if (kind === "INVOICE" ? state.hasInvoice : state.hasReceipt) return "already_issued";
  return null;
}
