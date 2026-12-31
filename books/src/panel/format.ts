// Числа панели. Суммы приходят строкой Decimal: в число их не переводим, иначе
// большие суммы теряют копейки. Группы разрядов и знак дроби — по языку панели.

export type PanelLocale = "en" | "ru";

export function panelLocale(raw: string | null | undefined): PanelLocale {
  return raw === "ru" ? "ru" : "en";
}

const SEP: Record<PanelLocale, { group: string; dec: string }> = {
  en: { group: ",", dec: "." },
  ru: { group: "\u202f", dec: "," },
};

/** «1234567.5» → «1 234 567,50» при dp=2. Знак минус — настоящий минус. */
export function formatAmount(raw: string | null | undefined, locale: PanelLocale, dp = 2): string {
  if (raw == null || raw === "") return "";
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(raw.trim());
  if (!m) return raw;
  const [, neg, int, frac = ""] = m;
  const f = dp > 0 ? (frac + "0".repeat(dp)).slice(0, Math.max(dp, frac.replace(/0+$/, "").length)) : frac.replace(/0+$/, "");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, SEP[locale].group);
  const zero = /^0+$/.test(int) && /^0*$/.test(f);
  return `${neg && !zero ? "−" : ""}${grouped}${f ? SEP[locale].dec + f : ""}`;
}

/** Поле даты из запроса: только `YYYY-MM-DD`, иначе умолчание. */
export function dateParam(raw: unknown, fallback: string): string {
  return typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(raw)) ? raw : fallback;
}

export const ymd = (d: Date) => d.toISOString().slice(0, 10);
export function monthStartOf(d: Date): string {
  return ymd(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)));
}

/** Дата записью языка: `31.12.2026` по-русски, `2026-12-31` по-английски (без разночтений месяца и дня). */
export function formatDate(iso: string, locale: PanelLocale): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m || locale !== "ru") return iso;
  return `${m[3]}.${m[2]}.${m[1]}`;
}
