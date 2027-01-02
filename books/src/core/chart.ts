import type { AccountType } from "@prisma/client";

// Универсальный план счетов: не страновой. Пакет страны позже добавит свои счета и
// сопоставление с национальным планом. Названия — на языке организации (en, ru).

export type ChartRow = {
  code: string;
  key: string;
  type: AccountType;
  parent: string | null;
  postable: boolean;
  en: string;
  ru: string;
};

const R = (code: string, key: string, type: AccountType, parent: string | null, postable: boolean, en: string, ru: string): ChartRow =>
  ({ code, key, type, parent, postable, en, ru });

export const UNIVERSAL_CHART: readonly ChartRow[] = [
  R("1", "assets", "ASSET", null, false, "Assets", "Активы"),
  R("10", "transit", "ASSET", "1", true, "Money in transit", "Деньги в пути"),
  R("11", "cash", "ASSET", "1", false, "Cash on hand", "Касса"),
  R("12", "bank", "ASSET", "1", false, "Bank accounts", "Банковские счета"),
  R("13", "acquiring", "ASSET", "1", false, "Acquiring clearing", "Расчёты с эквайрингом"),
  R("14", "crypto", "ASSET", "1", false, "Crypto wallets", "Криптокошельки"),
  R("15", "exchange", "ASSET", "1", false, "Exchange accounts", "Счета на биржах"),
  R("149", "crypto_valuation", "ASSET", "14", true, "Crypto assets — adjustment to cost", "Криптоактивы — поправка до себестоимости"),
  R("16", "receivables", "ASSET", "1", true, "Receivables from customers", "Расчёты с покупателями"),
  R("17", "inventory", "ASSET", "1", true, "Inventory", "Запасы"),
  R("18", "fixed_assets", "ASSET", "1", true, "Fixed assets", "Основные средства"),
  R("189", "depreciation_acc", "ASSET", "1", true, "Accumulated depreciation", "Накопленная амортизация"),
  R("19", "vat_input", "ASSET", "1", true, "Input tax receivable", "Налог к возмещению"),
  R("2", "liabilities", "LIABILITY", null, false, "Liabilities", "Обязательства"),
  R("21", "payables", "LIABILITY", "2", true, "Payables to suppliers", "Расчёты с поставщиками"),
  R("22", "vat_output", "LIABILITY", "2", true, "Tax payable", "Налог к уплате"),
  R("23", "client_funds", "LIABILITY", "2", true, "Client funds held", "Средства клиентов"),
  R("24", "loans", "LIABILITY", "2", true, "Loans received", "Займы полученные"),
  R("25", "payroll", "LIABILITY", "2", true, "Payroll payable", "Расчёты по оплате труда"),
  R("251", "payroll_social", "LIABILITY", "2", true, "Social insurance payable", "Расчёты по социальному страхованию"),
  R("252", "payroll_tax", "LIABILITY", "2", true, "Wage tax withheld", "Налог на доходы работников к уплате"),
  R("26", "gift_cards", "LIABILITY", "2", true, "Gift certificates outstanding", "Обязательства по сертификатам"),
  R("3", "equity", "EQUITY", null, false, "Equity", "Капитал"),
  R("31", "capital", "EQUITY", "3", true, "Share capital", "Уставный капитал"),
  R("32", "retained", "EQUITY", "3", true, "Retained earnings", "Нераспределённая прибыль"),
  R("33", "opening", "EQUITY", "3", true, "Opening balances", "Вводные остатки"),
  R("4", "income", "INCOME", null, false, "Income", "Доходы"),
  R("41", "sales", "INCOME", "4", true, "Sales revenue", "Выручка"),
  R("42", "fees_income", "INCOME", "4", true, "Fee and commission income", "Комиссионные доходы"),
  R("43", "fx_gain", "INCOME", "4", true, "Exchange rate gains", "Положительные курсовые разницы"),
  R("44", "other_income", "INCOME", "4", true, "Other income", "Прочие доходы"),
  R("45", "crypto_gain", "INCOME", "4", true, "Realised gains on crypto assets", "Реализованный доход по криптоактивам"),
  R("5", "expenses", "EXPENSE", null, false, "Expenses", "Расходы"),
  R("50", "depreciation_exp", "EXPENSE", "5", true, "Depreciation", "Амортизация"),
  R("51", "cogs", "EXPENSE", "5", true, "Cost of goods sold", "Себестоимость продаж"),
  R("52", "services_exp", "EXPENSE", "5", true, "Services purchased", "Покупные услуги"),
  R("53", "salaries", "EXPENSE", "5", true, "Salaries", "Оплата труда"),
  R("531", "salaries_social", "EXPENSE", "5", true, "Employer social contributions", "Взносы работодателя"),
  R("54", "fees_exp", "EXPENSE", "5", true, "Bank and payment fees", "Банковские и платёжные комиссии"),
  R("55", "fx_loss", "EXPENSE", "5", true, "Exchange rate losses", "Отрицательные курсовые разницы"),
  R("56", "network_fees", "EXPENSE", "5", true, "Blockchain network fees", "Комиссии сети блокчейна"),
  R("57", "shortages", "EXPENSE", "5", true, "Shortages and write-offs", "Недостачи и списания"),
  R("58", "other_exp", "EXPENSE", "5", true, "Other expenses", "Прочие расходы"),
  R("59", "crypto_loss", "EXPENSE", "5", true, "Realised losses on crypto assets", "Реализованный убыток по криптоактивам"),
];

/** Куда ложится счёт плана денежного счёта каждого вида. */
export const MONEY_PARENT = {
  CASH: "cash",
  BANK: "bank",
  ACQUIRING: "acquiring",
  CRYPTO_WALLET: "crypto",
  EXCHANGE: "exchange",
} as const;

export const CHART_LOCALES = ["en", "ru"] as const;
export function chartName(row: ChartRow, locale: string): string {
  return locale === "ru" ? row.ru : row.en;
}
