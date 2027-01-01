import type { EntryInput } from "./post.js";
import { Dec } from "./money.js";

// Ручная проводка из панели (слайс KV). Форма присылает строки рядами — счёт, сторона,
// сумма, оценка и пояснение; здесь они становятся телом проводки той же двери `postEntry`,
// что у API. Своих правил денег тут нет: баланс, курсы и единицы проверяет ядро.
//
// Вводные остатки — та же проводка, в которой разницу дебета и кредита забирает счёт
// «Вводные остатки» (`opening`): человек переносит из старой программы сальдо счетов по
// одному, а уравнивать их руками незачем.

export const MANUAL_ROWS_DEFAULT = 6;
export const MANUAL_ROWS_MAX = 40;

export type ManualAccount = {
  code: string;
  /** Единица счёта, если у счёта своя (кошелёк в BTC, банк в USD); иначе валюта учёта. */
  unit: string | null;
  /** Денежный счёт, которому принадлежит счёт плана: строка несёт его, иначе касса и банк не увидят движения. */
  moneyAccountId: string | null;
  postable: boolean;
  archived: boolean;
};

export type ManualRowIn = { account: string; side: string; amount: string; value: string; memo: string };
export type ManualErr = { code: string; row?: number };

/** «1 234,50» → «1234.50»; пустое — null; мусор — undefined. */
export function parseFormAmount(raw: string): string | null | undefined {
  const s = raw.replace(/[\s\u00a0\u202f']/g, "");
  if (!s) return null;
  let v = s;
  if (v.includes(",") && v.includes(".")) v = v.lastIndexOf(",") > v.lastIndexOf(".") ? v.replace(/\./g, "").replace(",", ".") : v.replace(/,/g, "");
  else v = v.replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(v)) return undefined;
  if (new Dec(v).isZero()) return undefined;
  return v;
}

/** Ряды формы: `acc`, `side`, `amt`, `val`, `lmemo` — по одному значению на ряд. */
export function rowsOf(f: URLSearchParams): ManualRowIn[] {
  const acc = f.getAll("acc");
  const side = f.getAll("side");
  const amt = f.getAll("amt");
  const val = f.getAll("val");
  const memo = f.getAll("lmemo");
  return acc.slice(0, MANUAL_ROWS_MAX).map((a, i) => ({
    account: a.trim(), side: (side[i] ?? "").trim(), amount: (amt[i] ?? "").trim(), value: (val[i] ?? "").trim(), memo: (memo[i] ?? "").trim().slice(0, 300),
  }));
}

export type ManualOpts = {
  date: string;
  memo: string;
  dimension?: string | null;
  baseCurrency: string;
  /** Код счёта «Вводные остатки», когда разницу надо уравнять на него. */
  openingAccount?: string | null;
  externalId?: string;
};

/**
 * Собрать тело проводки. Пустой ряд (ни счёта, ни суммы) пропускается; начатый ряд без
 * счёта или суммы — отказ с номером ряда, иначе человек не поймёт, что его строка пропала.
 */
export function manualEntryInput(rows: readonly ManualRowIn[], accounts: ReadonlyMap<string, ManualAccount>, o: ManualOpts): EntryInput | ManualErr {
  const lines: EntryInput["lines"] = [];
  let dBase = new Dec(0);
  let cBase = new Dec(0);
  let baseKnown = true;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const n = i + 1;
    if (!r.account && !r.amount && !r.value && !r.memo) continue;
    if (!r.account) return { code: "row_account_required", row: n };
    const acc = accounts.get(r.account);
    if (!acc) return { code: "account_unknown", row: n };
    if (!acc.postable) return { code: "account_group", row: n };
    if (acc.archived) return { code: "account_archived", row: n };
    if (r.side !== "D" && r.side !== "C") return { code: "side_invalid", row: n };
    const amount = parseFormAmount(r.amount);
    if (!amount) return { code: "amount_invalid", row: n };
    const foreign = !!acc.unit && acc.unit !== o.baseCurrency;
    const value = parseFormAmount(r.value);
    if (value === undefined) return { code: "value_invalid", row: n };
    if (value && !foreign) return { code: "value_not_needed", row: n };
    const base = foreign ? value : amount;
    if (base) {
      if (r.side === "D") dBase = dBase.plus(base); else cBase = cBase.plus(base);
    } else baseKnown = false;
    lines.push({
      ...(acc.moneyAccountId ? { moneyAccount: acc.moneyAccountId } : { account: acc.code }),
      side: r.side, amount,
      ...(foreign && value ? { baseAmount: value } : {}),
      ...(r.memo ? { memo: r.memo } : {}),
    });
  }
  if (o.openingAccount) {
    if (!lines.length) return { code: "lines_required" };
    if (!baseKnown) return { code: "opening_needs_value" };
    const diff = dBase.minus(cBase);
    if (!diff.isZero()) {
      lines.push({ account: o.openingAccount, side: diff.isPos() ? "C" : "D", amount: diff.abs().toString() });
    }
  }
  if (lines.length < 2) return { code: "lines_required" };
  return {
    date: o.date,
    ...(o.memo ? { memo: o.memo.slice(0, 500) } : {}),
    ...(o.dimension ? { dimensions: [o.dimension] } : {}),
    ...(o.externalId ? { externalId: o.externalId } : {}),
    docRef: { kind: o.openingAccount ? "opening" : "manual", id: o.externalId ?? "panel" },
    lines,
  };
}

/** Сторнировать из панели можно только ручную проводку: у прочих свой документ и своя отмена. */
export function manualReversible(e: { actorKind: string; reversesId: string | null; docRef: unknown }): boolean {
  const kind = (e.docRef as { kind?: string } | null)?.kind;
  return e.actorKind === "PANEL_USER" && !e.reversesId && (kind === "manual" || kind === "opening");
}
