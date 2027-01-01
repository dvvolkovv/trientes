import { Dec } from "../core/money.js";
import type { Note } from "./params.js";

// Шаблон декларации НДС как данные (слайс LA) — чистые правила, без базы. Форма страны —
// это строки (графы) с номером графы (у Австрии — Kennzahl), а значение графы — сумма
// оборотов налоговых кодов (KZ) или других граф. Своей арифметики налога у формы нет:
// она раскладывает по графам то, что уже посчитала сводка НДС по кодам (KS, KZ).
//
// Форма — подсказка платформы, как и прочее в пакете страны: её правит владелец
// платформы, подписывает консультант. Декларация отсюда не подаётся — это заполненный
// черновик формы, который человек переносит в FinanceOnline/ELSTER сам.

export type FormCol = "base" | "tax";
export type FormDir = "output" | "input";
/** Оборот налогового кода: база или налог, выставленный или полученный. */
export type CodeTerm = { code: string; dir: FormDir; part: FormCol; sign?: -1 };
/** Значение другой графы той же формы. */
export type BoxTerm = { box: string; col: FormCol; sign?: -1 };
export type FormTerm = CodeTerm | BoxTerm;

export type FormBox = {
  /** Ключ графы внутри формы: номер графы, у строки без номера — номер строки бланка. */
  id: string;
  /** Номер графы на бланке (Kennzahl); у промежуточной суммы его нет. */
  kz?: string;
  /** Второй номер графы, когда у налога свой (у Германии: 35 — база, 36 — налог). */
  kzTax?: string;
  /** Номер строки бланка (4.14). */
  line?: string;
  name: Note;
  /** Столбцы графы: нет правила — графа из книги не заполняется, её вносит человек. */
  base?: FormTerm[];
  tax?: FormTerm[];
  /** Графа — итог формы (к уплате / к возмещению). */
  result?: boolean;
};
export type FormSection = { name: Note; boxes: FormBox[] };
/** Обороты, которых бланк не спрашивает (база закупок): «не разнесено» о них не говорит. */
export type FormIgnore = { code?: string; dir: FormDir; part: FormCol };
export type ReturnForm = {
  key: string;
  name: Note;
  /** Версия бланка, по которой собран шаблон. */
  version: string;
  source?: string;
  sections: FormSection[];
  ignore?: FormIgnore[];
};

const ID = /^[A-Z0-9][A-Z0-9_.-]{0,15}$/;
const CODE = /^[A-Z0-9][A-Z0-9_.-]{0,15}$/;

export type FormParse = { ok: true; value: ReturnForm } | { ok: false; code: string; at?: string };

function note(raw: unknown): Note {
  const out: Note = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [l, v] of Object.entries(raw as Record<string, unknown>)) {
      if (/^[a-z]{2}$/.test(l) && typeof v === "string" && v.trim()) out[l] = v.trim().slice(0, 300);
    }
  } else if (typeof raw === "string" && raw.trim()) out.en = raw.trim().slice(0, 300);
  return out;
}

function term(raw: unknown): FormTerm | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const sign = r.sign === -1 ? { sign: -1 as const } : {};
  if (r.sign !== undefined && r.sign !== -1 && r.sign !== 1) return null;
  const col = r.part ?? r.col;
  if (col !== "base" && col !== "tax") return null;
  if (typeof r.code === "string") {
    const code = r.code.trim().toUpperCase();
    if (!CODE.test(code) || (r.dir !== "output" && r.dir !== "input")) return null;
    return { code, dir: r.dir, part: col, ...sign };
  }
  if (typeof r.box === "string") {
    const box = r.box.trim().toUpperCase();
    if (!ID.test(box)) return null;
    return { box, col, ...sign };
  }
  return null;
}

/**
 * Проверка шаблона, пришедшего отовсюду (посев, админ, база). Ключи граф уникальны,
 * ссылки ведут на существующие графы, циклов нет, итог формы ровно один.
 */
export function parseReturnForm(raw: unknown): FormParse {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, code: "form_invalid" };
  const r = raw as Record<string, unknown>;
  const key = typeof r.key === "string" ? r.key.trim().toUpperCase() : "";
  if (!ID.test(key)) return { ok: false, code: "form_key_invalid" };
  const version = typeof r.version === "string" ? r.version.trim().slice(0, 40) : "";
  if (!version) return { ok: false, code: "form_version_required" };
  if (!Array.isArray(r.sections) || !r.sections.length || r.sections.length > 30) return { ok: false, code: "form_sections_invalid" };
  const sections: FormSection[] = [];
  const ids = new Set<string>();
  let results = 0;
  let total = 0;
  for (const s of r.sections as unknown[]) {
    if (!s || typeof s !== "object" || !Array.isArray((s as Record<string, unknown>).boxes)) return { ok: false, code: "form_sections_invalid" };
    const sec = s as Record<string, unknown>;
    const boxes: FormBox[] = [];
    for (const b of sec.boxes as unknown[]) {
      if (++total > 200) return { ok: false, code: "form_too_big" };
      if (!b || typeof b !== "object") return { ok: false, code: "form_box_invalid" };
      const x = b as Record<string, unknown>;
      const id = typeof x.id === "string" ? x.id.trim().toUpperCase() : "";
      if (!ID.test(id)) return { ok: false, code: "form_box_invalid" };
      if (ids.has(id)) return { ok: false, code: "form_box_duplicate", at: id };
      ids.add(id);
      const box: FormBox = { id, name: note(x.name) };
      if (typeof x.kz === "string" && /^\d{1,4}$/.test(x.kz.trim())) box.kz = x.kz.trim();
      if (typeof x.kzTax === "string" && /^\d{1,4}$/.test(x.kzTax.trim())) box.kzTax = x.kzTax.trim();
      if (typeof x.line === "string" && /^[0-9.]{1,8}$/.test(x.line.trim())) box.line = x.line.trim();
      for (const col of ["base", "tax"] as const) {
        if (x[col] === undefined || x[col] === null) continue;
        if (!Array.isArray(x[col])) return { ok: false, code: "form_term_invalid", at: id };
        const terms: FormTerm[] = [];
        for (const t of x[col] as unknown[]) {
          const p = term(t);
          if (!p) return { ok: false, code: "form_term_invalid", at: id };
          terms.push(p);
        }
        box[col] = terms;
      }
      if (x.result === true) { box.result = true; results += 1; }
      boxes.push(box);
    }
    sections.push({ name: note(sec.name), boxes });
  }
  if (results !== 1) return { ok: false, code: "form_result_invalid" };
  const all = sections.flatMap((s) => s.boxes);
  for (const b of all) {
    for (const t of [...(b.base ?? []), ...(b.tax ?? [])]) {
      if ("box" in t && !ids.has(t.box)) return { ok: false, code: "form_ref_unknown", at: b.id };
    }
  }
  // Цикл: графа, которая через другие графы ссылается на себя.
  const byId = new Map(all.map((b) => [b.id, b]));
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): string | null => {
    const st = state.get(id);
    if (st === 2) return null;
    if (st === 1) return id;
    state.set(id, 1);
    const b = byId.get(id)!;
    for (const t of [...(b.base ?? []), ...(b.tax ?? [])]) {
      if ("box" in t) { const c = visit(t.box); if (c) return c; }
    }
    state.set(id, 2);
    return null;
  };
  for (const b of all) { const c = visit(b.id); if (c) return { ok: false, code: "form_cycle", at: c }; }
  const out: ReturnForm = { key, name: note(r.name), version, sections };
  if (r.ignore !== undefined) {
    if (!Array.isArray(r.ignore) || r.ignore.length > 60) return { ok: false, code: "form_ignore_invalid" };
    const ignore: FormIgnore[] = [];
    for (const x of r.ignore as unknown[]) {
      const o = (x ?? {}) as Record<string, unknown>;
      if ((o.dir !== "output" && o.dir !== "input") || (o.part !== "base" && o.part !== "tax")) return { ok: false, code: "form_ignore_invalid" };
      const code = typeof o.code === "string" ? o.code.trim().toUpperCase() : undefined;
      if (code !== undefined && !CODE.test(code)) return { ok: false, code: "form_ignore_invalid" };
      ignore.push({ ...(code ? { code } : {}), dir: o.dir, part: o.part });
    }
    if (ignore.length) out.ignore = ignore;
  }
  if (typeof r.source === "string" && /^https:\/\//.test(r.source)) out.source = r.source.slice(0, 300);
  return { ok: true, value: out };
}

export const readReturnForm = (raw: unknown): ReturnForm | null => {
  const p = parseReturnForm(raw);
  return p.ok ? p.value : null;
};

/** Оборот по коду и направлению — то, что отдаёт сводка НДС (`summary.codes`). */
export type CodeAmount = { code: string; direction: FormDir; base: Dec; tax: Dec };

export type BoxValue = { id: string; base: Dec | null; tax: Dec | null };
export type FilledForm = {
  boxes: Map<string, BoxValue>;
  result: { id: string; value: Dec };
  /** Обороты кодов, которые не попали ни в одну графу: их надо разнести руками. */
  unmapped: { code: string; direction: FormDir; part: FormCol; amount: Dec }[];
};

/**
 * Заполнить форму. Графа без правила остаётся пустой (`null`) — это не ноль: её значение
 * не следует из книги. Код, которого в периоде не было, даёт ноль — оборота не было.
 * Итог формы — налоговый столбец графы-итога.
 */
export function fillReturnForm(form: ReturnForm, codes: readonly CodeAmount[]): FilledForm {
  const amount = new Map<string, Dec>();
  for (const c of codes) {
    for (const part of ["base", "tax"] as const) {
      const k = `${c.code}|${c.direction}|${part}`;
      amount.set(k, (amount.get(k) ?? new Dec(0)).plus(c[part]));
    }
  }
  const used = new Set<string>();
  const all = form.sections.flatMap((s) => s.boxes);
  const byId = new Map(all.map((b) => [b.id, b]));
  const memo = new Map<string, BoxValue>();
  const value = (id: string): BoxValue => {
    const hit = memo.get(id);
    if (hit) return hit;
    const b = byId.get(id)!;
    const col = (terms: FormTerm[] | undefined): Dec | null => {
      if (!terms) return null;
      let v = new Dec(0);
      for (const t of terms) {
        let x: Dec;
        if ("code" in t) {
          const k = `${t.code}|${t.dir}|${t.part}`;
          used.add(k);
          x = amount.get(k) ?? new Dec(0);
        } else x = value(t.box)[t.col] ?? new Dec(0);
        v = v.plus(t.sign === -1 ? x.negated() : x);
      }
      return v;
    };
    const out = { id, base: col(b.base), tax: col(b.tax) };
    memo.set(id, out);
    return out;
  };
  for (const b of all) value(b.id);
  const res = all.find((b) => b.result)!;
  const unmapped: FilledForm["unmapped"] = [];
  for (const [k, v] of amount) {
    if (v.isZero() || used.has(k)) continue;
    const [code, direction, part] = k.split("|") as [string, FormDir, FormCol];
    if (form.ignore?.some((g) => g.dir === direction && g.part === part && (!g.code || g.code === code))) continue;
    unmapped.push({ code, direction, part, amount: v });
  }
  unmapped.sort((a, b) => a.code.localeCompare(b.code) || a.direction.localeCompare(b.direction) || a.part.localeCompare(b.part));
  const rv = memo.get(res.id)!;
  return { boxes: memo, result: { id: res.id, value: rv.tax ?? rv.base ?? new Dec(0) }, unmapped };
}

/**
 * Свои коды организации, названные «в декларации как» код страны (слайс LE): их обороты
 * идут в графы того кода. Подмена имени — до заполнения формы, поэтому правила граф
 * остаются правилами страны, а не копиями под каждый свой код.
 */
export function applyReportAs(codes: readonly CodeAmount[], aliases: ReadonlyMap<string, string>): CodeAmount[] {
  if (!aliases.size) return [...codes];
  return codes.map((c) => { const to = aliases.get(c.code); return to ? { ...c, code: to } : c; });
}

/** Коды, на которые ссылается форма, — для проверки, что у организации они есть. */
export function formCodes(form: ReturnForm): string[] {
  const s = new Set<string>();
  for (const b of form.sections.flatMap((x) => x.boxes)) {
    for (const t of [...(b.base ?? []), ...(b.tax ?? [])]) if ("code" in t) s.add(t.code);
  }
  return [...s].sort();
}

export const boxName = (b: Pick<FormBox, "name" | "id">, locale: string) => b.name[locale] ?? b.name.en ?? b.name.de ?? Object.values(b.name)[0] ?? b.id;
