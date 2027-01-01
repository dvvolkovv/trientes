import type { DimensionKind, Side } from "@prisma/client";
import { Dec, parseAmount, places, roundTo, sum } from "./money.js";
import type { UnitInfo } from "./units.js";
import { checkLineCode, inferTaxCode, type EffectiveCode } from "../country/tax-codes.js";

// Правила проводки — чистые, без базы: их читают запись и тест. База лишь подаёт
// найденные счета, единицы, курсы и аналитики.

export const MAX_LINES = 200;

export type LineInput = {
  account?: string;        // код счёта
  moneyAccount?: string;   // номер денежного счёта — счёт плана и единица берутся у него
  side: "D" | "C";
  amount: string | number;
  unit?: string;
  baseAmount?: string | number;
  rate?: string | number;
  qty?: string | number;
  item?: string;
  counterparty?: string;
  dimensions?: string[];
  memo?: string;
  /** Ставка налога у строки счёта налога (слайс KS): по ней сводка НДС делит оборот. */
  taxRate?: string | number;
  /** Облагаемая база этой строки налога в валюте учёта. */
  taxBase?: string | number;
  /** Налоговый код (слайс KZ): что это за оборот — ставка, освобождение, поставка в ЕС. */
  taxCode?: string;
};

export type AccountRef = { id: string; code: string; postable: boolean; archived: boolean; unit: string | null; systemKey?: string | null };

/** Счета налога: только у их строк бывают ставка и база (слайс KS). */
export const TAX_KEYS = new Set(["vat_output", "vat_input"]);
export type MoneyRef = { id: string; accountId: string; unit: string; archived: boolean; dimensionId: string | null };
export type DimRef = { id: string; kind: DimensionKind; parentId: string | null; archived: boolean };

export type BuildCtx = {
  baseCurrency: string;
  baseDecimals: number;
  accountsByCode: Map<string, AccountRef>;
  accountsById: Map<string, AccountRef>;
  money: Map<string, MoneyRef>;
  unit: (code: string) => UnitInfo | null;
  /** Курс единицы к валюте учёта на дату проводки (уже найденный базой). */
  rateOf: (unit: string) => Dec | null;
  dims: Map<string, DimRef>;
  items: Set<string>;
  counterparties: Set<string>;
  /** Действующие налоговые коды организации и дата проводки (слайс KZ). Нет — коды не проверяются и не ставятся. */
  taxCodes?: readonly EffectiveCode[];
  date?: string;
};

export type BuiltLine = {
  n: number;
  accountId: string;
  side: Side;
  amount: Dec;
  unit: string;
  baseAmount: Dec;
  rate: Dec;
  qty: Dec | null;
  itemId: string | null;
  counterpartyId: string | null;
  moneyAccountId: string | null;
  memo: string | null;
  taxRate: Dec | null;
  taxBase: Dec | null;
  taxCode: string | null;
  dims: { dimensionId: string; kind: DimensionKind }[];
};

export type BuildError = { code: string; line?: number; detail?: string };

/** Аналитики строки с предками: касса приносит точку и филиал. Два значения одного вида — отказ. */
export function expandDims(ids: readonly string[], dims: Map<string, DimRef>): BuiltLine["dims"] | BuildError {
  const byKind = new Map<DimensionKind, string>();
  for (const id of ids) {
    let cur = dims.get(id);
    if (!cur) return { code: "dimension_unknown", detail: id };
    if (cur.archived) return { code: "dimension_archived", detail: id };
    let guard = 0;
    while (cur && guard++ < 10) {
      const had = byKind.get(cur.kind);
      if (had && had !== cur.id) return { code: "dimension_conflict", detail: cur.kind };
      byKind.set(cur.kind, cur.id);
      cur = cur.parentId ? dims.get(cur.parentId) : undefined;
    }
  }
  return [...byKind].map(([kind, dimensionId]) => ({ kind, dimensionId }));
}

/**
 * `entryDims` — аналитики шапки: ложатся на каждую строку. Продажа в кассе филиала
 * относит к филиалу и выручку, и налог, а не одну денежную строку.
 */
export function buildLines(input: readonly LineInput[], ctx: BuildCtx, entryDims: readonly string[] = []): BuiltLine[] | BuildError {
  if (input.length < 2) return { code: "lines_required" };
  if (input.length > MAX_LINES) return { code: "too_many_lines" };
  const out: BuiltLine[] = [];
  for (let i = 0; i < input.length; i++) {
    const l = input[i];
    const n = i + 1;
    const err = (code: string, detail?: string): BuildError => ({ code, line: n, detail });

    let money: MoneyRef | null = null;
    if (l.moneyAccount) {
      money = ctx.money.get(l.moneyAccount) ?? null;
      if (!money) return err("money_account_unknown");
      if (money.archived) return err("money_account_archived");
    }
    let acc: AccountRef | undefined;
    if (l.account) acc = ctx.accountsByCode.get(l.account);
    else if (money) acc = ctx.accountsById.get(money.accountId);
    if (!acc) return err(l.account || money ? "account_unknown" : "account_required");
    if (money && acc.id !== money.accountId) return err("money_account_mismatch");
    if (!acc.postable) return err("account_group");
    if (acc.archived) return err("account_archived");

    const unitCode = (l.unit ?? money?.unit ?? acc.unit ?? ctx.baseCurrency).trim().toUpperCase();
    const unit = ctx.unit(unitCode);
    if (!unit) return err("unit_unknown", unitCode);
    if ((acc.unit && acc.unit !== unit.code) || (money && money.unit !== unit.code)) return err("unit_mismatch", unitCode);

    const amount = parseAmount(l.amount);
    if (!amount || amount.isZero()) return err("amount_invalid");
    if (places(amount) > unit.decimals) return err("amount_precision", String(unit.decimals));

    let base: Dec;
    let rate: Dec;
    if (unit.code === ctx.baseCurrency) {
      rate = new Dec(1);
      base = amount;
      if (l.baseAmount !== undefined) {
        const b = parseAmount(l.baseAmount);
        if (!b || !b.equals(amount)) return err("base_mismatch");
      }
    } else if (l.baseAmount !== undefined) {
      const b = parseAmount(l.baseAmount);
      if (!b || b.isZero()) return err("base_amount_invalid");
      if (places(b) > ctx.baseDecimals) return err("base_amount_precision", String(ctx.baseDecimals));
      base = b;
      rate = b.div(amount).toDecimalPlaces(18, Dec.ROUND_HALF_UP);
    } else {
      const given = l.rate !== undefined ? parseAmount(l.rate) : null;
      if (l.rate !== undefined && (!given || given.isZero())) return err("rate_invalid");
      const r = given ?? ctx.rateOf(unit.code);
      if (!r) return err("rate_missing", unit.code);
      rate = r;
      base = roundTo(amount.times(r), ctx.baseDecimals);
      if (base.isZero()) return err("base_amount_zero");
    }

    let qty: Dec | null = null;
    if (l.qty !== undefined) {
      qty = parseAmount(l.qty);
      if (!qty || qty.isZero() || places(qty) > 6) return err("qty_invalid");
    }
    if (l.item && !ctx.items.has(l.item)) return err("item_unknown");
    if (l.counterparty && !ctx.counterparties.has(l.counterparty)) return err("counterparty_unknown");

    let taxRate: Dec | null = null;
    let taxBase: Dec | null = null;
    if (l.taxRate !== undefined || l.taxBase !== undefined) {
      if (!acc.systemKey || !TAX_KEYS.has(acc.systemKey)) return err("tax_rate_account");
      // Ставку может назвать код (слайс KZ) — тогда достаточно базы.
      if (l.taxBase === undefined || (l.taxRate === undefined && !l.taxCode?.trim())) return err("tax_rate_pair");
      if (l.taxRate !== undefined) {
        taxRate = parseAmount(l.taxRate);
        if (!taxRate || taxRate.isNeg() || taxRate.gt(100) || places(taxRate) > 2) return err("tax_rate_value_invalid");
      }
      taxBase = parseAmount(l.taxBase);
      if (!taxBase || taxBase.isNeg() || places(taxBase) > ctx.baseDecimals) return err("tax_base_invalid");
    }

    // Налоговый код: названный проверяется, у строки налога без кода — угадывается по
    // ставке, если такой код единственный (внутренний оборот).
    let taxCode: string | null = null;
    const isTax = !!acc.systemKey && TAX_KEYS.has(acc.systemKey);
    if (l.taxCode !== undefined && l.taxCode.trim()) {
      if (!ctx.taxCodes) return err("tax_code_unknown");
      const chk = checkLineCode(ctx.taxCodes, l.taxCode, ctx.date ?? "", { taxAccount: isTax, rate: taxRate ? taxRate.toNumber() : null });
      if (!chk.ok) return err(chk.code);
      if (isTax && !taxBase) return err("tax_rate_pair");
      if (isTax && !taxRate && chk.rate !== null) {
        taxRate = new Dec(chk.rate);
        if (taxRate.gt(100) || places(taxRate) > 2) return err("tax_rate_value_invalid");
      }
      taxCode = chk.code;
    } else if (isTax && taxRate && ctx.taxCodes && ctx.date) {
      taxCode = inferTaxCode(ctx.taxCodes, taxRate.toNumber(), acc.systemKey === "vat_output" ? "OUTPUT" : "INPUT", ctx.date);
    }

    const dimIds = [...entryDims, ...(l.dimensions ?? [])];
    if (money?.dimensionId && !dimIds.includes(money.dimensionId)) dimIds.push(money.dimensionId);
    const dims = expandDims(dimIds, ctx.dims);
    if (!Array.isArray(dims)) return { ...dims, line: n };

    out.push({
      n, accountId: acc.id, side: l.side, amount, unit: unit.code, baseAmount: base, rate, qty,
      itemId: l.item ?? null, counterpartyId: l.counterparty ?? null, moneyAccountId: money?.id ?? null,
      memo: l.memo?.trim() || null, taxRate, taxBase, taxCode, dims,
    });
  }
  return balanceError(out) ?? out;
}

/** Дебет равен кредиту в валюте учёта всегда, а в одной единице — и в самой единице. */
export function balanceError(lines: readonly BuiltLine[]): BuildError | null {
  const d = sum(lines.filter((l) => l.side === "D").map((l) => l.baseAmount));
  const c = sum(lines.filter((l) => l.side === "C").map((l) => l.baseAmount));
  if (!d.equals(c)) return { code: "unbalanced", detail: d.minus(c).toString() };
  const units = new Set(lines.map((l) => l.unit));
  if (units.size === 1) {
    const du = sum(lines.filter((l) => l.side === "D").map((l) => l.amount));
    const cu = sum(lines.filter((l) => l.side === "C").map((l) => l.amount));
    if (!du.equals(cu)) return { code: "unbalanced_unit", detail: du.minus(cu).toString() };
  }
  return null;
}

/** Сторно: те же строки с обратной стороной — суммы и оценки не пересчитываются. */
export function reverseSide(s: Side): Side {
  return s === "D" ? "C" : "D";
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function parseDate(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const d = new Date(raw + "T00:00:00Z");
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw ? null : raw;
}
