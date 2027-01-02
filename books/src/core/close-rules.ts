import { Dec } from "./money.js";

// Закрытие месяца и движение денег (слайс KP) — чистые правила, под тестом.
//
// Лист проверки ничего не решает сам: он называет то, что обычно забывают до закрытия
// (открытая смена, неразнесённая выписка, черновик счёта, не начисленная амортизация, не
// проведённый результат по монетам). Закрыть месяц с открытыми пунктами можно — банковская
// строка бывает следующего месяца по смыслу, — но только явным «всё равно», и что осталось
// открытым, записывается в сам месяц.

export const CHECK_KEYS = ["open_shifts", "bank_open", "draft_invoices", "depreciation_due", "crypto_due", "payroll_draft"] as const;
export type CheckKey = (typeof CHECK_KEYS)[number];
export type CheckItem = { key: CheckKey; count: number; amount: string | null };

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Первый и последний день месяца `YYYY-MM`. */
export function monthBounds(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

export function prevMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Месяцы от `first` до `last` включительно, новые первыми, не больше `take`. */
export function monthsDesc(first: string, last: string, take = 24): string[] {
  const out: string[] = [];
  for (let m = last; m >= first && out.length < take; m = prevMonth(m)) out.push(m);
  return out;
}

/** Пустые пункты не держат; порядок — порядок реестра (его и печатает экран). */
export function openItemsOf(items: readonly CheckItem[]): CheckItem[] {
  return CHECK_KEYS.map((k) => items.find((i) => i.key === k)).filter((i): i is CheckItem => !!i && i.count > 0);
}

// ── Движение денег ─────────────────────────────────────────────────────────

export const FLOW_SECTIONS = ["operating", "investing", "financing", "opening"] as const;
export type FlowSection = (typeof FLOW_SECTIONS)[number];

/**
 * К какому разделу отчёта относится счёт на той стороне проводки, что не деньги. Всё, что не
 * названо, — текущая деятельность: выручка, покупатели, поставщики, налоги, расходы. «Вводные
 * остатки» движением денег не являются — это деньги, которые уже были до начала учёта.
 */
export function flowSectionOf(systemKey: string | null): FlowSection {
  switch (systemKey) {
    case "fixed_assets": case "depreciation_acc": return "investing";
    case "loans": case "capital": case "retained": return "financing";
    case "opening": return "opening";
    default: return "operating";
  }
}

export type FlowInputLine = { accountId: string; side: "D" | "C"; baseAmount: Dec };
export type FlowEntry = { lines: FlowInputLine[] };

/**
 * Прямой метод: у каждой проводки, задевшей деньги, движение денег делится по счетам той
 * стороны, что не деньги, — ровно на их суммы, без пропорций. Проводка сходится в валюте
 * учёта, значит сумма вкладов равна изменению денег. Проводка, где обе стороны — деньги
 * (инкассация, перевод между своими кошельками, обмен монеты на евро), в отчёт не идёт:
 * деньги не пришли и не ушли, а переложились.
 */
export function cashFlowByAccount(entries: readonly FlowEntry[], isMoney: (accountId: string) => boolean): { byAccount: Map<string, Dec>; internal: number } {
  const byAccount = new Map<string, Dec>();
  let internal = 0;
  for (const e of entries) {
    if (!e.lines.some((l) => isMoney(l.accountId))) continue;
    const others = e.lines.filter((l) => !isMoney(l.accountId));
    if (!others.length) { internal++; continue; }
    for (const l of others) {
      const v = l.side === "C" ? l.baseAmount : l.baseAmount.neg();
      byAccount.set(l.accountId, (byAccount.get(l.accountId) ?? new Dec(0)).plus(v));
    }
  }
  return { byAccount, internal };
}

/** Остаток денег в валюте учёта по строкам денежных счетов. */
export function moneyTotal(lines: readonly FlowInputLine[]): Dec {
  return lines.reduce((a, l) => (l.side === "D" ? a.plus(l.baseAmount) : a.minus(l.baseAmount)), new Dec(0));
}
