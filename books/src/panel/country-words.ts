import type { PanelLocale } from "./format.js";

// Слова страницы «Правила страны» (слайс KM). Отдельный словарь: у параметров пакета
// своя ось ключей, и держать их в общем словаре панели значило бы раздувать его.

type W = Record<string, string>;
const EN: W = {
  title: "Country rules",
  intro: "Our hints for this country with the source of each one. Any value can be replaced with your own — yours applies from then on. Hints are not legal advice.",
  no_country: "The organisation's country is not set — name it in the business cabinet on Trientes.",
  no_pack: "We have no rules for {c} yet. You can enter your own values below.",
  draft: "Not checked by a tax advisor of this country yet — check with yours.",
  verified: "Checked by {by} on {d}.",
  checked_on: "Hints last compared with the sources on {d}.",
  g_vat: "VAT", g_invoice: "Invoices", g_crypto: "Crypto", g_cash: "Cash registers", g_records: "Records",
  hint: "Our hint", own: "Your value", applies: "Applies", from_own: "yours", from_pack: "hint", none: "not set",
  source: "Source", set_by: "set by {who} on {d}", edit: "Enter your own value", save: "Save your value",
  restore: "Return to our hint", note: "Your note (optional)",
  rates_help: "One rate per line: «20», «4.9 from 2026-07-01», «0 from 2024-01-01 to 2025-12-31 # note».",
  list_help: "One item per line.",
  yes: "yes", no: "no", forbidden: "Only a person who can edit the books can change these values.",
  saved: "Saved.", restored: "Returned to our hint.",
  err_rate_invalid: "Line {line}: the rate must be a number below 100.",
  err_rate_date_invalid: "Line {line}: dates must be YYYY-MM-DD, «to» not before «from».",
  err_value_required: "Enter a value.", err_money_invalid: "Enter an amount as a number.", err_percent_invalid: "Enter a percentage below 100.",
  err_int_invalid: "Enter a whole number within the allowed range.", err_bool_invalid: "Choose yes or no.", err_choice_invalid: "Choose one of the options.",
  err_too_many: "Too many items.", err_too_long: "The text is too long.", err_method_locked: "The coin cost method is locked: a result has already been posted with it.",
  err_no_hint: "There is no hint to return to.", err_generic: "Could not save. Try again.", err_csrf: "The page is out of date — reload it.",
  p_vat_rates: "VAT rates", p_vat_small_business_limit: "Small business exemption limit", p_vat_small_business_tolerance: "Tolerance over the limit",
  p_vat_filing_period: "VAT return period", p_vat_monthly_threshold: "Monthly returns when last year exceeded", p_vat_filing_due: "VAT return due",
  p_vat_annual_due: "Annual VAT return due", p_invoice_small_limit: "Small-amount invoice up to", p_invoice_required_fields: "Mandatory invoice fields",
  p_einvoice_b2g: "E-invoice formats for public bodies", p_einvoice_b2b_required: "E-invoices mandatory between businesses",
  p_crypto_method: "Coin cost method", p_crypto_pool: "Average kept per", p_crypto_gains_rate: "Tax rate on crypto gains",
  p_fiscal_required: "Fiscal cash register required", p_fiscal_turnover_limit: "…when yearly turnover exceeds", p_fiscal_cash_limit: "…and cash sales exceed",
  p_fiscal_note: "What the register must do", p_retention_years: "Keep records for (years)", p_saft_variant: "SAF-T", p_chart_standard: "Chart of accounts standard",
  p_rates_source: "Exchange rates source",
  o_monthly: "monthly", o_quarterly: "quarterly", o_yearly: "yearly", o_FIFO: "FIFO", o_AVERAGE: "moving average",
  o_organization: "organisation", o_wallet: "wallet",
  method_hint: "The coin cost method is the same switch as on the Crypto page; it locks with the first posted result.",
};
const RU: W = {
  title: "Правила страны",
  intro: "Наши подсказки по этой стране с источником каждой. Любое значение можно заменить своим — дальше действует ваше. Подсказка — не юридическая консультация.",
  no_country: "Страна организации не названа — назовите её в кабинете предприятия на Trientes.",
  no_pack: "Правил для {c} у нас пока нет. Свои значения можно вписать ниже.",
  draft: "Ещё не проверено налоговым консультантом этой страны — сверьтесь со своим.",
  verified: "Проверено: {by}, {d}.",
  checked_on: "Подсказки последний раз сверены с источниками {d}.",
  g_vat: "НДС", g_invoice: "Счета", g_crypto: "Криптовалюта", g_cash: "Кассы", g_records: "Учёт и хранение",
  hint: "Наша подсказка", own: "Ваше значение", applies: "Действует", from_own: "ваше", from_pack: "подсказка", none: "не задано",
  source: "Источник", set_by: "задал(а) {who}, {d}", edit: "Вписать своё значение", save: "Сохранить своё",
  restore: "Вернуть нашу подсказку", note: "Ваше пояснение (по желанию)",
  rates_help: "По ставке в строке: «20», «4,9 с 2026-07-01», «0 с 2024-01-01 по 2025-12-31 # пояснение».",
  list_help: "По пункту в строке.",
  yes: "да", no: "нет", forbidden: "Менять значения может тот, кому открыта правка учёта.",
  saved: "Сохранено.", restored: "Возвращена наша подсказка.",
  err_rate_invalid: "Строка {line}: ставка — число меньше 100.",
  err_rate_date_invalid: "Строка {line}: даты в виде ГГГГ-ММ-ДД, «по» не раньше «с».",
  err_value_required: "Впишите значение.", err_money_invalid: "Впишите сумму числом.", err_percent_invalid: "Впишите процент меньше 100.",
  err_int_invalid: "Впишите целое число в допустимых пределах.", err_bool_invalid: "Выберите «да» или «нет».", err_choice_invalid: "Выберите один из вариантов.",
  err_too_many: "Слишком много пунктов.", err_too_long: "Слишком длинный текст.", err_method_locked: "Метод себестоимости монет заперт: по нему уже проведён результат.",
  err_no_hint: "Подсказки, к которой вернуться, нет.", err_generic: "Не удалось сохранить. Попробуйте ещё раз.", err_csrf: "Страница устарела — обновите её.",
  p_vat_rates: "Ставки НДС", p_vat_small_business_limit: "Порог освобождения малого предприятия", p_vat_small_business_tolerance: "Допуск сверх порога",
  p_vat_filing_period: "Период декларации НДС", p_vat_monthly_threshold: "Ежемесячно, если за прошлый год больше", p_vat_filing_due: "Срок декларации НДС",
  p_vat_annual_due: "Срок годовой декларации НДС", p_invoice_small_limit: "Счёт на малую сумму — до", p_invoice_required_fields: "Обязательные поля счёта",
  p_einvoice_b2g: "Электронные счета госорганам — форматы", p_einvoice_b2b_required: "Электронный счёт обязателен между предприятиями",
  p_crypto_method: "Метод себестоимости монет", p_crypto_pool: "Средняя считается по", p_crypto_gains_rate: "Ставка налога на доход от крипты",
  p_fiscal_required: "Фискальная касса обязательна", p_fiscal_turnover_limit: "…при годовом обороте свыше", p_fiscal_cash_limit: "…и наличных продажах свыше",
  p_fiscal_note: "Что должна делать касса", p_retention_years: "Хранить документы (лет)", p_saft_variant: "SAF-T", p_chart_standard: "Стандарт плана счетов",
  p_rates_source: "Источник курсов",
  o_monthly: "ежемесячно", o_quarterly: "ежеквартально", o_yearly: "раз в год", o_FIFO: "FIFO", o_AVERAGE: "скользящая средняя",
  o_organization: "организации целиком", o_wallet: "каждому кошельку",
  method_hint: "Метод монет — тот же переключатель, что на странице «Криптовалюта»; запирается первым проведённым результатом.",
};

export function cw(locale: PanelLocale, key: string, vars: Record<string, string | number> = {}): string {
  const s = (locale === "ru" ? RU : EN)[key] ?? EN[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_m, k) => (k in vars ? String(vars[k]) : `{${k}}`));
}
export const COUNTRY_WORD_KEYS = { EN, RU };
