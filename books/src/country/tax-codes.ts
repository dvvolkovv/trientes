import type { Note, Rate } from "./params.js";

// Налоговые коды (слайс KZ) — чистые правила, без базы. Код отвечает не «сколько
// налога», а «что это за оборот»: обычная ставка, освобождение, поставка внутри ЕС,
// обратное начисление. Из этого потом собирается декларация по графам — ставкой одной
// этого не сказать: у освобождённой поставки и у нулевой ставки налог одинаковый (ноль),
// а в декларации это разные графы.
//
// Коды — данные, а не код программы: у страны они лежат в пакете (подсказка, её правит
// платформа), у организации — свои (сильнее подсказки). У страны без своих кодов набор
// выводится из её ставок НДС — тогда он помечен «выведен из ставок».

export const TAX_CODE_KINDS = [
  "STANDARD", "REDUCED", "ZERO", "EXEMPT", "REVERSE_CHARGE",
  "INTRA_EU_SUPPLY", "INTRA_EU_ACQUISITION", "IMPORT", "EXPORT", "OUT_OF_SCOPE",
] as const;
export type TaxCodeKind = (typeof TAX_CODE_KINDS)[number];

/** Чей оборот: выставлен (продажа), получен (покупка) или бывает и тем и другим. */
export const TAX_DIRECTIONS = ["OUTPUT", "INPUT", "BOTH"] as const;
export type TaxDirection = (typeof TAX_DIRECTIONS)[number];

/** Виды, у которых налога нет вовсе: код ставится у строки выручки или расхода. */
export const NO_TAX_KINDS: ReadonlySet<TaxCodeKind> = new Set(["ZERO", "EXEMPT", "INTRA_EU_SUPPLY", "EXPORT", "OUT_OF_SCOPE"]);
/** Виды, которые угадываются по ставке строки налога (внутренний оборот). */
const DOMESTIC: ReadonlySet<TaxCodeKind> = new Set(["STANDARD", "REDUCED", "ZERO"]);

export type TaxCode = {
  code: string;
  kind: TaxCodeKind;
  direction: TaxDirection;
  /** Ставка, если у кода есть налог; `null` — налога нет (освобождение, поставка в ЕС). */
  rate: number | null;
  from?: string;
  to?: string;
  name: Note;
  source?: string;
  /** Свой код: в декларации считать его как этот код страны (слайс LE). */
  reportAs?: string;
};

export type CodeSource = "pack" | "derived" | "own";
export type EffectiveCode = TaxCode & { from_: CodeSource; disabled: boolean; overridesPack: boolean };

const CODE = /^[A-Z0-9][A-Z0-9_.-]{0,15}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: string) => DATE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

export type CodeParse = { ok: true; value: TaxCode } | { ok: false; code: string };

/** Проверка кода, пришедшего отовсюду (форма, API, посев, база). */
export function parseTaxCode(raw: unknown): CodeParse {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, code: "tax_code_invalid" };
  const r = raw as Record<string, unknown>;
  const code = typeof r.code === "string" ? r.code.trim().toUpperCase() : "";
  if (!CODE.test(code)) return { ok: false, code: "tax_code_invalid" };
  const kind = r.kind as TaxCodeKind;
  if (!TAX_CODE_KINDS.includes(kind)) return { ok: false, code: "tax_code_kind_invalid" };
  const direction = (r.direction ?? "BOTH") as TaxDirection;
  if (!TAX_DIRECTIONS.includes(direction)) return { ok: false, code: "tax_code_direction_invalid" };
  let rate: number | null = null;
  if (r.rate !== null && r.rate !== undefined && r.rate !== "") {
    const n = typeof r.rate === "number" ? r.rate : Number(String(r.rate).trim().replace(",", "."));
    if (!Number.isFinite(n) || n < 0 || n >= 100 || Number(n.toFixed(2)) !== n) return { ok: false, code: "tax_code_rate_invalid" };
    rate = n;
  }
  // Освобождение и поставка в ЕС налога не несут; ставка у них была бы утверждением,
  // которого закон не делает.
  if (NO_TAX_KINDS.has(kind) && kind !== "ZERO" && rate !== null) return { ok: false, code: "tax_code_rate_not_allowed" };
  if (kind === "ZERO" && rate !== null && rate !== 0) return { ok: false, code: "tax_code_rate_not_allowed" };
  if (!NO_TAX_KINDS.has(kind) && rate === null) return { ok: false, code: "tax_code_rate_required" };
  const out: TaxCode = { code, kind, direction, rate: kind === "ZERO" ? 0 : rate, name: {} };
  for (const k of ["from", "to"] as const) {
    const v = typeof r[k] === "string" ? (r[k] as string).trim() : "";
    if (!v) continue;
    if (!validDate(v)) return { ok: false, code: "tax_code_date_invalid" };
    out[k] = v;
  }
  if (out.from && out.to && out.to < out.from) return { ok: false, code: "tax_code_date_invalid" };
  if (r.name && typeof r.name === "object" && !Array.isArray(r.name)) {
    for (const [l, v] of Object.entries(r.name as Record<string, unknown>)) {
      if (/^[a-z]{2}$/.test(l) && typeof v === "string" && v.trim()) out.name[l] = v.trim().slice(0, 120);
    }
  } else if (typeof r.name === "string" && r.name.trim()) out.name.en = r.name.trim().slice(0, 120);
  if (typeof r.source === "string" && /^https:\/\//.test(r.source)) out.source = r.source.slice(0, 300);
  if (r.reportAs !== undefined && r.reportAs !== null && r.reportAs !== "") {
    const to = typeof r.reportAs === "string" ? r.reportAs.trim().toUpperCase() : "";
    if (!CODE.test(to) || to === code) return { ok: false, code: "tax_code_report_as_invalid" };
    out.reportAs = to;
  }
  return { ok: true, value: out };
}

/**
 * «В декларации как»: цель — код страны (не свой), того же вида и той же ставки. Иначе
 * освобождённая продажа легла бы в графу облагаемых, а база и налог графы разошлись бы.
 */
export function reportAsProblem(own: TaxCode, codes: readonly EffectiveCode[]): string | null {
  if (!own.reportAs) return null;
  const to = codes.find((c) => c.code === own.reportAs);
  if (!to || to.from_ === "own") return "tax_code_report_as_unknown";
  if (to.kind !== own.kind || (to.rate ?? null) !== (own.rate ?? null)) return "tax_code_report_as_mismatch";
  return null;
}

/** Своё имя → код страны, в котором его считать. Отключённый код тоже: строки с ним были. */
export function reportAsMap(codes: readonly EffectiveCode[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const c of codes) if (c.from_ === "own" && c.reportAs) m.set(c.code, c.reportAs);
  return m;
}

/** Список кодов из базы: негодное отбрасывается (fail-closed), повтор кода — первый. */
export function readTaxCodes(raw: unknown): TaxCode[] {
  if (!Array.isArray(raw)) return [];
  const out: TaxCode[] = [];
  for (const x of raw) {
    const p = parseTaxCode(x);
    if (p.ok && !out.some((c) => c.code === p.value.code)) out.push(p.value);
  }
  return out;
}

const rateKey = (r: number) => String(r).replace(".", "_");

/**
 * Набор кодов из ставок страны, когда у пакета своих нет: по коду на ставку плюс
 * освобождение, поставка и приобретение внутри ЕС, обратное начисление. Обратное
 * начисление и приобретение идут по наибольшей ставке — так у большинства стран, и
 * это помечено словами.
 */
export function deriveTaxCodes(rates: readonly Rate[]): TaxCode[] {
  const distinct = [...new Map(rates.map((r) => [`${r.rate}|${r.from ?? ""}|${r.to ?? ""}`, r])).values()];
  if (!distinct.length) return [];
  const top = Math.max(...distinct.map((r) => r.rate));
  const out: TaxCode[] = [];
  for (const r of distinct.sort((a, b) => b.rate - a.rate)) {
    const kind: TaxCodeKind = r.rate === 0 ? "ZERO" : r.rate === top ? "STANDARD" : "REDUCED";
    const code = `V${rateKey(r.rate)}${r.from ? `-${r.from.slice(0, 4)}` : ""}`;
    if (out.some((c) => c.code === code)) continue;
    out.push({
      code, kind, direction: "BOTH", rate: r.rate, ...(r.from ? { from: r.from } : {}), ...(r.to ? { to: r.to } : {}),
      name: kind === "ZERO" ? { en: "Zero rate", ru: "Нулевая ставка" } : { en: `VAT ${r.rate} %`, ru: `НДС ${r.rate} %` },
    });
  }
  out.push(
    { code: "EX", kind: "EXEMPT", direction: "BOTH", rate: null, name: { en: "Exempt", ru: "Освобождено" } },
    { code: "IC", kind: "INTRA_EU_SUPPLY", direction: "OUTPUT", rate: null, name: { en: "Intra-EU supply", ru: "Поставка в другую страну ЕС" } },
    { code: "IA", kind: "INTRA_EU_ACQUISITION", direction: "INPUT", rate: top, name: { en: `Intra-EU acquisition ${top} %`, ru: `Приобретение в ЕС ${top} %` } },
    { code: "RC", kind: "REVERSE_CHARGE", direction: "INPUT", rate: top, name: { en: `Reverse charge ${top} %`, ru: `Обратное начисление ${top} %` } },
  );
  return out;
}

export type OwnCode = { code: string; data: unknown; disabled: boolean };

/**
 * Действующий набор: свой код сильнее кода страны с тем же именем, отключённый код
 * страны остаётся в списке (его видно), но строке не ставится.
 */
export function effectiveTaxCodes(pack: readonly TaxCode[], derived: boolean, own: readonly OwnCode[]): EffectiveCode[] {
  const out: EffectiveCode[] = pack.map((c) => ({ ...c, from_: derived ? "derived" : "pack", disabled: false, overridesPack: false }));
  for (const o of own) {
    const i = out.findIndex((c) => c.code === o.code);
    if (o.data) {
      const p = parseTaxCode(o.data);
      if (!p.ok) continue;
      const e: EffectiveCode = { ...p.value, from_: "own", disabled: o.disabled, overridesPack: i >= 0 };
      if (i >= 0) out[i] = e; else out.push(e);
    } else if (i >= 0) out[i] = { ...out[i], disabled: o.disabled };
  }
  return out;
}

export const codeActiveOn = (c: Pick<TaxCode, "from" | "to">, date: string) => (!c.from || c.from <= date) && (!c.to || c.to >= date);

/**
 * Код по ставке строки налога, когда его не назвали: только внутренний оборот и только
 * если такой код единственный на дату — иначе угадывать нечем и кода нет.
 */
export function inferTaxCode(codes: readonly EffectiveCode[], rate: number, direction: "OUTPUT" | "INPUT", date: string): string | null {
  const hit = codes.filter((c) => !c.disabled && DOMESTIC.has(c.kind) && c.rate === rate && codeActiveOn(c, date)
    && (c.direction === "BOTH" || c.direction === direction));
  return hit.length === 1 ? hit[0].code : null;
}

export type LineCodeCheck =
  | { ok: true; code: string; rate: number | null }
  | { ok: false; code: string };

/**
 * Код у строки. У строки налога код обязан нести ставку, и названная ставка с ним
 * сходится; у прочих строк годится только код без налога (освобождение, поставка в ЕС) —
 * налог с кодом «20 %» должен стоять строкой налога, а не растворяться в выручке.
 */
export function checkLineCode(
  codes: readonly EffectiveCode[], code: string, date: string,
  line: { taxAccount: boolean; rate: number | null },
): LineCodeCheck {
  const c = codes.find((x) => x.code === code.trim().toUpperCase());
  if (!c) return { ok: false, code: "tax_code_unknown" };
  if (c.disabled) return { ok: false, code: "tax_code_disabled" };
  if (!codeActiveOn(c, date)) return { ok: false, code: "tax_code_inactive" };
  if (line.taxAccount) {
    if (c.rate === null) return { ok: false, code: "tax_code_no_rate" };
    if (line.rate !== null && line.rate !== c.rate) return { ok: false, code: "tax_code_rate_mismatch" };
    return { ok: true, code: c.code, rate: c.rate };
  }
  if (!NO_TAX_KINDS.has(c.kind)) return { ok: false, code: "tax_code_needs_tax_line" };
  return { ok: true, code: c.code, rate: null };
}

export const codeName = (c: Pick<TaxCode, "name" | "code">, locale: string) => c.name[locale] ?? c.name.en ?? Object.values(c.name)[0] ?? c.code;
