// Параметры странового пакета (слайс KM). Реестр в коде, значения — в базе: у ключа
// есть тип, проверка и слова на языках панели, а число и источник правит человек —
// мы (пакет страны) или сама организация (своё значение сильнее подсказки).
//
// Подсказка — не закон: пакет помечен «не проверен», пока его не подписал консультант
// страны, и рядом с каждым числом стоит источник, по которому его можно проверить.

export type ParamType = "rates" | "brackets" | "money" | "percent" | "int" | "bool" | "choice" | "list" | "text";
export type ParamGroup = "vat" | "invoice" | "crypto" | "cash" | "payroll" | "records";

export type ParamDef = {
  key: string;
  group: ParamGroup;
  type: ParamType;
  options?: readonly string[];
  min?: number;
  max?: number;
  /** Значение организации пишет не таблица правил, а своя дверь (метод монет — Tenant.cryptoMethod). */
  ownDoor?: "cryptoMethod";
};

export const PARAMS: readonly ParamDef[] = [
  { key: "vat_rates", group: "vat", type: "rates" },
  { key: "vat_small_business_limit", group: "vat", type: "money" },
  { key: "vat_small_business_tolerance", group: "vat", type: "percent" },
  { key: "vat_filing_period", group: "vat", type: "choice", options: ["monthly", "quarterly", "yearly"] },
  { key: "vat_monthly_threshold", group: "vat", type: "money" },
  { key: "vat_filing_due", group: "vat", type: "text" },
  { key: "vat_annual_due", group: "vat", type: "text" },
  { key: "invoice_small_limit", group: "invoice", type: "money" },
  { key: "invoice_required_fields", group: "invoice", type: "list" },
  { key: "einvoice_b2g", group: "invoice", type: "list" },
  { key: "einvoice_b2b_required", group: "invoice", type: "bool" },
  { key: "crypto_method", group: "crypto", type: "choice", options: ["FIFO", "AVERAGE"], ownDoor: "cryptoMethod" },
  { key: "crypto_pool", group: "crypto", type: "choice", options: ["organization", "wallet"] },
  { key: "crypto_gains_rate", group: "crypto", type: "percent" },
  { key: "fiscal_required", group: "cash", type: "bool" },
  { key: "fiscal_turnover_limit", group: "cash", type: "money" },
  { key: "fiscal_cash_limit", group: "cash", type: "money" },
  { key: "fiscal_note", group: "cash", type: "text" },
  // Зарплата (слайс LJ): оценка расчёта, которую проверяет человек. Налог по шкале — только
  // там, где закон даёт шкалу; иначе (Германия — официальная программа расчёта) он вводится.
  { key: "payroll_si_employee", group: "payroll", type: "percent" },
  { key: "payroll_si_employer", group: "payroll", type: "percent" },
  { key: "payroll_si_ceiling", group: "payroll", type: "money" },
  { key: "payroll_si_floor", group: "payroll", type: "money" },
  { key: "payroll_tax_mode", group: "payroll", type: "choice", options: ["brackets", "manual"] },
  { key: "payroll_tax_brackets", group: "payroll", type: "brackets" },
  { key: "payroll_salaries_per_year", group: "payroll", type: "int", min: 12, max: 14 },
  { key: "payroll_note", group: "payroll", type: "text" },
  { key: "retention_years", group: "records", type: "int", min: 1, max: 30 },
  { key: "saft_variant", group: "records", type: "text" },
  { key: "chart_standard", group: "records", type: "text" },
  { key: "rates_source", group: "records", type: "text" },
] as const;

export const GROUPS: readonly ParamGroup[] = ["vat", "invoice", "crypto", "cash", "payroll", "records"];
export const paramDef = (key: string) => PARAMS.find((p) => p.key === key) ?? null;

/** Ступень шкалы налога: доход за год свыше `from` облагается по `rate`. */
export type Bracket = { from: number; rate: number };

/** Ставка налога с датами действия: «с» включительно, «по» включительно. */
export type Rate = { rate: number; from?: string; to?: string; note?: string };
export type ParamValue = Rate[] | Bracket[] | string | number | boolean | string[];

/** Значение в пакете: число плюс то, по чему его проверить. */
/** Пояснение — на языках панели; не названо на языке страницы — берётся английское. */
export type Note = Record<string, string>;
export type PackEntry = { value: ParamValue; source?: string; note?: Note };
export type PackValues = Record<string, PackEntry>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string) => DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

function num(raw: string): number | null {
  const t = raw.trim().replace(",", ".");
  if (!/^\d{1,9}(\.\d{1,4})?$/.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

export type ParseResult = { ok: true; value: ParamValue } | { ok: false; code: string; line?: number };

/**
 * Разбор того, что набрал человек. У ставок строка — «20», «4,9 с 2026-07-01»,
 * «0 2024-01-01 2025-12-31 # фотоэлектрика»: число, затем даты «с» и «по», после «#» —
 * пояснение. Пустая строка пропускается.
 */
export function parseParam(def: ParamDef, raw: string): ParseResult {
  const text = raw.replace(/\r/g, "").trim();
  switch (def.type) {
    case "rates": {
      const out: Rate[] = [];
      const lines = text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const [body, ...noteParts] = lines[i].split("#");
        const toks = body.replace(/;/g, " ").trim().split(/\s+/).filter(Boolean);
        if (!toks.length) continue;
        const rate = num(toks[0].replace("%", ""));
        if (rate === null || rate >= 100) return { ok: false, code: "rate_invalid", line: i + 1 };
        const r: Rate = { rate };
        let want: "from" | "to" | null = null;
        for (const tok of toks.slice(1)) {
          if (/^(с|c|from|ab)$/i.test(tok)) { want = "from"; continue; }
          if (/^(по|to|bis)$/i.test(tok)) { want = "to"; continue; }
          if (!validDate(tok)) return { ok: false, code: "rate_date_invalid", line: i + 1 };
          const slot = want ?? (r.from === undefined ? "from" : "to");
          if (r[slot] !== undefined) return { ok: false, code: "rate_date_invalid", line: i + 1 };
          r[slot] = tok;
          want = null;
        }
        if (want) return { ok: false, code: "rate_date_invalid", line: i + 1 };
        if (r.from && r.to && r.to < r.from) return { ok: false, code: "rate_date_invalid", line: i + 1 };
        const note = noteParts.join("#").trim().slice(0, 120);
        if (note) r.note = note;
        out.push(r);
      }
      if (!out.length) return { ok: false, code: "value_required" };
      if (out.length > 20) return { ok: false, code: "too_many" };
      return { ok: true, value: out };
    }
    case "brackets": {
      // «0 0», «13539 20»… — с какого годового дохода и по какой ставке; первая ступень с нуля.
      const out: Bracket[] = [];
      const lines = text.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const toks = lines[i].split("#")[0].replace(/[%;]/g, " ").trim().split(/\s+/).filter(Boolean);
        if (!toks.length) continue;
        const from = toks.length === 2 ? num(toks[0].replace(/['’]/g, "")) : null;
        const rate = toks.length === 2 ? num(toks[1]) : null;
        if (from === null || rate === null || rate >= 100) return { ok: false, code: "bracket_invalid", line: i + 1 };
        if (out.length && from <= out.at(-1)!.from) return { ok: false, code: "bracket_order", line: i + 1 };
        out.push({ from, rate });
      }
      if (!out.length) return { ok: false, code: "value_required" };
      if (out[0].from !== 0) return { ok: false, code: "bracket_order", line: 1 };
      if (out.length > 12) return { ok: false, code: "too_many" };
      return { ok: true, value: out };
    }
    case "money": {
      const v = num(text.replace(/[\s']/g, ""));
      return v === null ? { ok: false, code: "money_invalid" } : { ok: true, value: String(v) };
    }
    case "percent": {
      const v = num(text.replace("%", ""));
      return v === null || v >= 100 ? { ok: false, code: "percent_invalid" } : { ok: true, value: v };
    }
    case "int": {
      if (!/^\d{1,4}$/.test(text)) return { ok: false, code: "int_invalid" };
      const v = Number(text);
      if ((def.min !== undefined && v < def.min) || (def.max !== undefined && v > def.max)) return { ok: false, code: "int_invalid" };
      return { ok: true, value: v };
    }
    case "bool":
      if (text === "yes" || text === "true") return { ok: true, value: true };
      if (text === "no" || text === "false") return { ok: true, value: false };
      return { ok: false, code: "bool_invalid" };
    case "choice":
      return def.options?.includes(text) ? { ok: true, value: text } : { ok: false, code: "choice_invalid" };
    case "list": {
      const items = text.split(/[\n,;]/).map((s) => s.trim()).filter(Boolean);
      if (!items.length) return { ok: false, code: "value_required" };
      if (items.length > 40 || items.some((s) => s.length > 80)) return { ok: false, code: "too_many" };
      return { ok: true, value: [...new Set(items)] };
    }
    case "text":
      if (!text) return { ok: false, code: "value_required" };
      if (text.length > 500) return { ok: false, code: "too_long" };
      return { ok: true, value: text };
  }
}

/** Проверка значения, пришедшего не из формы (API, посев, база): та же форма или отказ. */
export function checkValue(def: ParamDef, v: unknown): ParseResult {
  return parseParam(def, valueToText(def, v as ParamValue));
}

/** Значение обратно в текст формы — тем же синтаксисом, что принимает разбор. */
export function valueToText(def: ParamDef, v: ParamValue | null | undefined): string {
  if (v === null || v === undefined) return "";
  switch (def.type) {
    case "rates":
      return Array.isArray(v) ? (v as Rate[]).map((r) => `${r.rate}${r.from ? ` from ${r.from}` : ""}${r.to ? ` to ${r.to}` : ""}${r.note ? ` # ${r.note}` : ""}`).join("\n") : "";
    case "brackets":
      return Array.isArray(v) ? (v as Bracket[]).map((b) => `${b.from} ${b.rate}`).join("\n") : "";
    case "bool": return v === true ? "yes" : v === false ? "no" : "";
    case "list": return Array.isArray(v) ? (v as string[]).join("\n") : "";
    default: return String(v);
  }
}

/** Ставки, действующие на дату: те, у кого «с» не позже даты, а «по» не раньше. */
export function ratesOn(rates: Rate[], date: string): number[] {
  const out = rates.filter((r) => (!r.from || r.from <= date) && (!r.to || r.to >= date)).map((r) => r.rate);
  return [...new Set(out)];
}

/** Значения пакета из базы: всё, что не проходит проверку, отбрасывается (fail-closed). */
export function readPackValues(raw: unknown): PackValues {
  const out: PackValues = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, e] of Object.entries(raw as Record<string, unknown>)) {
    const def = paramDef(k);
    if (!def || !e || typeof e !== "object") continue;
    const entry = e as { value?: unknown; source?: unknown; note?: unknown };
    const r = checkValue(def, entry.value);
    if (!r.ok) continue;
    out[k] = { value: r.value };
    if (typeof entry.source === "string" && /^https:\/\//.test(entry.source)) out[k].source = entry.source.slice(0, 300);
    const note = readNote(entry.note);
    if (note) out[k].note = note;
  }
  return out;
}

/** Адрес источника: только https, разобранный как адрес (правило CP). */
export function parseSource(raw: string): { ok: true; value: string | null } | { ok: false } {
  const t = raw.trim();
  if (!t) return { ok: true, value: null };
  try {
    const u = new URL(t);
    if (u.protocol !== "https:" || u.username || u.password || t.length > 300) return { ok: false };
    return { ok: true, value: u.toString() };
  } catch { return { ok: false }; }
}

export function readNote(raw: unknown): Note | null {
  if (typeof raw === "string") return raw.trim() ? { en: raw.trim().slice(0, 500) } : null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Note = {};
  for (const [l, v] of Object.entries(raw as Record<string, unknown>)) {
    if (/^[a-z]{2}$/.test(l) && typeof v === "string" && v.trim()) out[l] = v.trim().slice(0, 500);
  }
  return Object.keys(out).length ? out : null;
}
export const noteIn = (n: Note | undefined | null, locale: string) => (n ? n[locale] ?? n.en ?? Object.values(n)[0] ?? null : null);
