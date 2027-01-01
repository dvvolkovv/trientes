import type { Prisma, PrismaClient, Tenant } from "@prisma/client";
import { readReturnForm, type ReturnForm } from "./return-form.js";
import { readRules } from "./rules.js";
import { readTaxCodeBook } from "./tax-code-book.js";
import type { EffectiveCode } from "./tax-codes.js";
import type { ParamValue } from "./params.js";

// Снимок правил страны в закрытом месяце (слайс LD). Месяц закрыли — значит, декларацию
// за него считали по тем правилам, что действовали в тот день. Подсказку пакета потом
// правят (консультант, платформа), и пересчитанная задним числом декларация за закрытый
// месяц разошлась бы с поданной. Поэтому в миг закрытия правила организации кладутся в
// сам месяц, а отчёты по периоду из одних закрытых месяцев читают их оттуда.

export const SNAPSHOT_V = 1;

export type RulesSnapshot = {
  v: typeof SNAPSHOT_V;
  takenAt: string;
  country: string | null;
  pack: { status: string; checkedOn: string; verifiedBy: string | null } | null;
  /** Действующее значение каждого параметра и откуда оно (своё или подсказка). */
  rules: Record<string, { value: ParamValue; from: "own" | "pack" }>;
  /** Пояснение подсказки срока декларации по языкам — оно печатается на экране НДС. */
  dueNote: Record<string, string> | null;
  taxCodes: EffectiveCode[];
  returnForm: ReturnForm | null;
  returnFormVerified: boolean;
};

export async function takeRulesSnapshot(db: PrismaClient, tenant: Tenant): Promise<RulesSnapshot> {
  const [book, codes, pack] = await Promise.all([
    readRules(db, tenant),
    readTaxCodeBook(db, tenant),
    tenant.country ? db.countryPack.findUnique({ where: { country: tenant.country }, select: { returnForm: true, status: true } }) : null,
  ]);
  const rules: RulesSnapshot["rules"] = {};
  let dueNote: RulesSnapshot["dueNote"] = null;
  for (const r of book.rules) {
    if (r.effective === null || r.from === "none") continue;
    rules[r.def.key] = { value: r.effective, from: r.from };
    if (r.def.key === "vat_filing_due" && r.from === "pack" && r.hint?.note) dueNote = { ...r.hint.note };
  }
  return {
    v: SNAPSHOT_V,
    takenAt: new Date().toISOString(),
    country: tenant.country,
    pack: book.pack ? { status: book.pack.status, checkedOn: book.pack.checkedOn, verifiedBy: book.pack.verifiedBy } : null,
    rules, dueNote,
    taxCodes: codes.codes,
    returnForm: readReturnForm(pack?.returnForm),
    returnFormVerified: pack?.status === "VERIFIED",
  };
}

/** Строгое чтение: не тот вид — снимка нет, и отчёт честно читает нынешние правила. */
export function readRulesSnapshot(raw: unknown): RulesSnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const s = raw as Partial<RulesSnapshot>;
  if (s.v !== SNAPSHOT_V || typeof s.takenAt !== "string" || Number.isNaN(Date.parse(s.takenAt))) return null;
  if (!s.rules || typeof s.rules !== "object" || !Array.isArray(s.taxCodes)) return null;
  return {
    v: SNAPSHOT_V, takenAt: s.takenAt, country: s.country ?? null, pack: s.pack ?? null,
    rules: s.rules, dueNote: s.dueNote ?? null, taxCodes: s.taxCodes,
    returnForm: readReturnForm(s.returnForm), returnFormVerified: !!s.returnFormVerified,
  };
}

/** Месяцы `YYYY-MM` с `from` по `to` (даты `YYYY-MM-DD`). */
export function monthsOf(from: string, to: string): string[] {
  const out: string[] = [];
  let y = +from.slice(0, 4), m = +from.slice(5, 7);
  const ey = +to.slice(0, 4), em = +to.slice(5, 7);
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

/**
 * Снимок, по которому считать период: только если закрыт каждый его месяц и у каждого есть
 * снимок; берётся снимок последнего месяца (он и есть день, когда период стал закрытым).
 * Хоть один месяц открыт — период живой, и правила нынешние.
 */
export function pickPeriodSnapshot(
  months: readonly string[],
  rows: ReadonlyMap<string, { closedAt: Date | null; rulesSnapshot: unknown }>,
): RulesSnapshot | null {
  let last: RulesSnapshot | null = null;
  for (const m of months) {
    const r = rows.get(m);
    if (!r?.closedAt) return null;
    const s = readRulesSnapshot(r.rulesSnapshot);
    if (!s) return null;
    last = s;
  }
  return last;
}

export async function periodSnapshot(db: PrismaClient | Prisma.TransactionClient, tenantId: string, from: string, to: string): Promise<RulesSnapshot | null> {
  const months = monthsOf(from, to);
  const rows = await db.period.findMany({ where: { tenantId, month: { in: months } }, select: { month: true, closedAt: true, rulesSnapshot: true } });
  return pickPeriodSnapshot(months, new Map(rows.map((r) => [r.month, r])));
}

/** Коды снимка, которые изменились с тех пор (есть в снимке и сейчас, но по-другому, или пропали). */
export function changedSince(snap: RulesSnapshot, nowRules: Record<string, ParamValue | null>, nowCodes: readonly EffectiveCode[]): boolean {
  // JSONB хранит ключи объекта своим порядком — сравнение обязано от него не зависеть.
  const canon = (v: unknown) => JSON.stringify(sortKeys(v ?? null));
  const keys = new Set([...Object.keys(snap.rules), ...Object.keys(nowRules).filter((k) => nowRules[k] !== null)]);
  for (const k of keys) if (canon(snap.rules[k]?.value) !== canon(nowRules[k])) return true;
  const sig = (cs: readonly EffectiveCode[]) => canon(cs.filter((c) => !c.disabled).map((c) => [c.code, c.kind, c.direction, c.rate, c.from ?? null, c.to ?? null, c.reportAs ?? null]).sort());
  return sig(snap.taxCodes) !== sig(nowCodes);
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  return v;
}
