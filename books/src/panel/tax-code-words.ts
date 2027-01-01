import type { PanelLocale } from "./format.js";

// Слова страницы «Налоговые коды» (слайс KZ). Свой словарь, как у правил страны.

type W = Record<string, string>;
const EN: W = {
  title: "Tax codes",
  intro: "A tax code says what kind of turnover a line is: standard or reduced rate, exempt, intra-EU supply, reverse charge. The VAT return is built from these codes, so a rate alone is not enough — an exempt sale and a zero-rated sale both carry no tax but go to different boxes.",
  src_pack: "Codes of {c} are our hints with sources — not checked by a tax advisor yet.",
  src_derived: "We have no codes for {c} yet: this set is derived from the country's VAT rates. Check it with your tax advisor.",
  src_none: "The country has neither codes nor VAT rates — add your own codes below.",
  infer: "A tax line without a code gets one by its rate when exactly one code of domestic turnover has that rate. Otherwise the line stays without a code, and the VAT summary says so.",
  col_code: "Code", col_kind: "Kind", col_dir: "Applies to", col_rate: "Rate", col_valid: "Valid", col_from: "From",
  origin_pack: "country", origin_derived: "from rates", origin_own: "yours", overrides: "replaces the country code",
  disabled: "switched off", always: "always", since: "from {d}", until: "to {d}", between: "{a} — {b}",
  k_STANDARD: "standard rate", k_REDUCED: "reduced rate", k_ZERO: "zero rate", k_EXEMPT: "exempt", k_REVERSE_CHARGE: "reverse charge",
  k_INTRA_EU_SUPPLY: "intra-EU supply", k_INTRA_EU_ACQUISITION: "intra-EU acquisition", k_IMPORT: "import", k_EXPORT: "export", k_OUT_OF_SCOPE: "outside the scope of VAT",
  d_OUTPUT: "sales", d_INPUT: "purchases", d_BOTH: "sales and purchases",
  disable: "Switch off", enable: "Switch on", delete: "Remove my code", edit: "Change", new_h: "Add your own code",
  f_code: "Code (latin letters and digits)", f_kind: "Kind", f_dir: "Applies to", f_rate: "Rate, %", f_rate_hint: "Leave empty for exempt, export and intra-EU supply — they carry no tax.",
  f_from: "Valid from", f_to: "Valid to", f_name: "Name", save: "Save code",
  forbidden: "Only a person who can edit the books can change codes.", source: "Source",
  saved: "Saved.", removed: "Removed.", switched: "Done.",
  err_tax_code_invalid: "The code must be 1–16 latin letters, digits or . _ -, starting with a letter or digit.",
  err_tax_code_kind_invalid: "Choose the kind.", err_tax_code_direction_invalid: "Choose what the code applies to.",
  err_tax_code_rate_invalid: "The rate must be a number from 0 to below 100, at most two decimals.",
  err_tax_code_rate_not_allowed: "This kind carries no tax — leave the rate empty.",
  err_tax_code_rate_required: "This kind carries tax — enter the rate.",
  err_tax_code_date_invalid: "Dates must be YYYY-MM-DD, «to» not before «from».",
  err_tax_code_unknown: "There is no such code.", err_generic: "Could not save. Try again.", err_csrf: "The page is out of date — reload it.",
  err_forbidden: "Only a person who can edit the books can change codes.",
  f_report_as: "In the VAT return, count as", f_report_as_none: "— under its own name —",
  f_report_as_hint: "Your code goes into the return boxes of the country code you name here. It must be a code of the same kind and rate — otherwise a base and its tax would land in different boxes.",
  report_as_row: "in the return: as {c}",
  err_tax_code_report_as_invalid: "A code with the country's own name is already that code — it needs no «count as».",
  err_tax_code_report_as_unknown: "Choose a country code to count it as.",
  err_tax_code_report_as_mismatch: "The country code must be of the same kind and rate as yours.",
};
const RU: W = {
  title: "Налоговые коды",
  intro: "Налоговый код говорит, что это за оборот: основная или пониженная ставка, освобождение, поставка в другую страну ЕС, обратное начисление. Декларация НДС собирается по кодам, поэтому одной ставки мало: у освобождённой продажи и у продажи по нулевой ставке налог одинаковый — ноль, а графы декларации разные.",
  src_pack: "Коды страны {c} — наши подсказки с источниками, консультантом пока не проверены.",
  src_derived: "Своих кодов страны {c} у нас пока нет: этот набор выведен из её ставок НДС. Сверьте его с консультантом.",
  src_none: "У страны нет ни кодов, ни ставок НДС — заведите свои коды ниже.",
  infer: "Строка налога без кода получает его по ставке, если код внутреннего оборота с такой ставкой ровно один. Иначе строка остаётся без кода, и сводка НДС это называет.",
  col_code: "Код", col_kind: "Вид", col_dir: "Для чего", col_rate: "Ставка", col_valid: "Действует", col_from: "Откуда",
  origin_pack: "страны", origin_derived: "из ставок", origin_own: "свой", overrides: "заменяет код страны",
  disabled: "отключён", always: "всегда", since: "с {d}", until: "по {d}", between: "{a} — {b}",
  k_STANDARD: "основная ставка", k_REDUCED: "пониженная ставка", k_ZERO: "нулевая ставка", k_EXEMPT: "освобождение", k_REVERSE_CHARGE: "обратное начисление",
  k_INTRA_EU_SUPPLY: "поставка в ЕС", k_INTRA_EU_ACQUISITION: "приобретение в ЕС", k_IMPORT: "ввоз", k_EXPORT: "вывоз", k_OUT_OF_SCOPE: "вне сферы НДС",
  d_OUTPUT: "продажи", d_INPUT: "покупки", d_BOTH: "продажи и покупки",
  disable: "Отключить", enable: "Включить", delete: "Убрать свой код", edit: "Изменить", new_h: "Завести свой код",
  f_code: "Код (латинские буквы и цифры)", f_kind: "Вид", f_dir: "Для чего", f_rate: "Ставка, %", f_rate_hint: "У освобождения, вывоза и поставки в ЕС ставку оставьте пустой — налога у них нет.",
  f_from: "Действует с", f_to: "Действует по", f_name: "Название", save: "Сохранить код",
  forbidden: "Менять коды может тот, кому открыта правка учёта.", source: "Источник",
  saved: "Сохранено.", removed: "Убрано.", switched: "Готово.",
  err_tax_code_invalid: "Код — от 1 до 16 латинских букв, цифр или . _ -, начинается с буквы или цифры.",
  err_tax_code_kind_invalid: "Выберите вид.", err_tax_code_direction_invalid: "Выберите, для чего код.",
  err_tax_code_rate_invalid: "Ставка — число от 0 и меньше 100, не больше двух знаков после запятой.",
  err_tax_code_rate_not_allowed: "У этого вида налога нет — оставьте ставку пустой.",
  err_tax_code_rate_required: "У этого вида есть налог — впишите ставку.",
  err_tax_code_date_invalid: "Даты в виде ГГГГ-ММ-ДД, «по» не раньше «с».",
  err_tax_code_unknown: "Такого кода нет.", err_generic: "Не удалось сохранить. Попробуйте ещё раз.", err_csrf: "Страница устарела — обновите её.",
  err_forbidden: "Менять коды может тот, кому открыта правка учёта.",
  f_report_as: "В декларации считать как", f_report_as_none: "— под своим именем —",
  f_report_as_hint: "Ваш код попадёт в графы декларации того кода страны, который вы здесь назовёте. Вид и ставка должны совпадать — иначе база и её налог легли бы в разные графы.",
  report_as_row: "в декларации: как {c}",
  err_tax_code_report_as_invalid: "Код с тем же именем, что у страны, и есть этот код — считать его «как» ничего не нужно.",
  err_tax_code_report_as_unknown: "Выберите код страны, как который его считать.",
  err_tax_code_report_as_mismatch: "Код страны должен быть того же вида и той же ставки, что ваш.",
};

export function tw(locale: PanelLocale, key: string, vars: Record<string, string | number> = {}): string {
  const s = (locale === "ru" ? RU : EN)[key] ?? EN[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_m, k) => (k in vars ? String(vars[k]) : `{${k}}`));
}
export const TAX_CODE_WORD_KEYS = { EN, RU };
