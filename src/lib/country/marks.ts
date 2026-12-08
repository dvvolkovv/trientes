/**
 * Знаки обязательной сертификации (ТЗ WPP 17, слайс EP). Реестр в коде — как лист
 * проверок AP, лестница BD, библиотека полей DX и группы ограничений EH: знаку нужны
 * слова на двенадцати языках, а строка из базы выходит на экран пустой (болезнь AU).
 *
 * Своей проверки сертификата по государственному реестру нет и не обещается: знак,
 * номер и срок — заявление продавца, подкреплённое документом или адресом реестра
 * (правило BV), а судит его модератор и жалоба (разборы EH и BV).
 */

export const CERT_MARKS = [
  "CE",
  "UKCA",
  "FCC",
  "UL",
  "CSA",
  "RCM",
  "PSE",
  "CCC",
  "EAC",
  "KC",
  "BIS",
  "NOM",
  "INMETRO",
  "other",
] as const;

export type CertMark = (typeof CERT_MARKS)[number];

export function isCertMark(value: unknown): value is CertMark {
  return typeof value === "string" && (CERT_MARKS as readonly string[]).includes(value);
}

/**
 * Подпись знака: у именованных — само обозначение (`CE` это имя собственное и переводу
 * не подлежит), у «другого» — название, которое написал продавец, как есть (приём
 * своей рубрики BV и своей оси DT).
 */
export function certMarkLabel(mark: string, custom: string | null | undefined): string {
  if (mark === "other") return (custom ?? "").trim() || "—";
  return isCertMark(mark) ? mark : mark;
}

/** Знаки, которые платформа вправе требовать профилем: «другое» требованием не бывает. */
export const REQUIRABLE_MARKS = CERT_MARKS.filter((m) => m !== "other");
