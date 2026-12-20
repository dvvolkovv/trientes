/**
 * Закрытие месяца бухгалтерии — чистые правила, без Prisma (слайс HO, спека
 * `docs/superpowers/specs/2026-12-20-tax-advisor-period-close-design.md`, раздел 3).
 *
 * **Ось — календарный месяц.** У произвольных диапазонов вопрос «закрыт ли этот день»
 * становится неоднозначным, как только два из них пересеклись, а охраннику нужен
 * однозначный ответ; месяц — та же ось, которой меряется табель (HL) и отчётность по НДС
 * в профиле страны (HA).
 *
 * **Закрыть можно только завершившийся месяц** в поясе отчётности предприятия (CL): в
 * текущем месяце факты ещё будут, и «замерший» текущий месяц был бы обещанием, которое
 * нарушится в тот же день.
 */
import { zonedDayKey, zonedStartOfDay } from "@/lib/reports/period";

/** Сколько завершившихся месяцев показываем к закрытию. Сторож, а не норма. */
export const CLOSABLE_MONTHS = 24;

/** Причина, по которой месяц не закрывается. Каждая названа своими словами на экране. */
export type CloseReason =
  | "month_invalid"
  | "month_not_over"
  | "currency_required"
  | "already_closed"
  | "not_found"
  | "forbidden"
  | "unauth"
  | "reason_required";

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** Разбор `YYYY-MM`. Негодная запись месяцем не является (правило DC). */
export function parseMonth(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return MONTH_RE.test(trimmed) ? trimmed : null;
}

/** Месяц мгновения в поясе предприятия. */
export function monthKey(at: Date, tz: string): string {
  return zonedDayKey(at, tz).slice(0, 7);
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + delta;
  const year = Math.floor(total / 12);
  const mon = total - year * 12 + 1;
  return `${String(year).padStart(4, "0")}-${String(mon).padStart(2, "0")}`;
}

/**
 * Границы месяца, выраженные мгновениями UTC: начало первого дня и начало первого дня
 * следующего месяца. Считаются двумя проходами смещения (`zonedStartOfDay`), иначе месяц
 * перевода часов съезжал бы на час (та же ловушка, что в CL и DI).
 */
export function monthRange(month: string, tz: string): { from: Date; to: Date } {
  return {
    from: zonedStartOfDay(`${month}-01`, tz),
    to: zonedStartOfDay(`${shiftMonth(month, 1)}-01`, tz),
  };
}

/** Завершился ли месяц целиком к этому мгновению. */
export function monthIsOver(month: string, now: Date, tz: string): boolean {
  return monthRange(month, tz).to.getTime() <= now.getTime();
}

/**
 * Месяцы, которые человеку предлагается закрыть: завершившиеся и ещё не закрытые,
 * свежие первыми. Уже закрытые в список выбора не идут — действие их всё равно отвергнет
 * (правило BI «обманка хуже отказа»).
 */
export function closableMonths(now: Date, tz: string, closed: readonly string[]): string[] {
  const taken = new Set(closed);
  const out: string[] = [];
  let month = shiftMonth(monthKey(now, tz), -1);
  for (let i = 0; i < CLOSABLE_MONTHS; i += 1) {
    if (!taken.has(month)) out.push(month);
    month = shiftMonth(month, -1);
  }
  return out;
}

export type CloseInput = {
  month: unknown;
  note?: unknown;
  /** Валюта учёта предприятия; `null` — итогов нет вовсе, и закрывать нечего (HJ). */
  accountingCurrency: string | null;
  /** Уже закрытые и не открытые обратно месяцы. */
  closed: readonly string[];
  now: Date;
  tz: string;
};

export type CloseChecked = { ok: true; month: string; note: string | null } | { ok: false; reason: CloseReason };

/**
 * Проверка закрытия. Порядок проверок — порядок их силы: сперва «это вообще месяц», потом
 * «он кончился», потом «есть чем считать итоги», и только потом «не закрыт ли уже».
 */
export function checkClose(input: CloseInput): CloseChecked {
  const month = parseMonth(input.month);
  if (!month) return { ok: false, reason: "month_invalid" };
  if (!monthIsOver(month, input.now, input.tz)) return { ok: false, reason: "month_not_over" };
  if (!input.accountingCurrency) return { ok: false, reason: "currency_required" };
  if (input.closed.includes(month)) return { ok: false, reason: "already_closed" };
  const note = typeof input.note === "string" ? input.note.trim() : "";
  return { ok: true, month, note: note.length > 0 ? note.slice(0, 500) : null };
}

/** Причина открытия обратно обязательна: её читает тот, кто закрывал (порог AP). */
export function checkReopenReason(raw: unknown): { ok: true; reason: string } | { ok: false; reason: "reason_required" } {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (text.length < 3) return { ok: false, reason: "reason_required" };
  return { ok: true, reason: text.slice(0, 500) };
}

/**
 * Снимок итогов на момент закрытия. Не второй автор чисел: он отвечает на вопрос «с чем
 * работал консультант», а не «сколько у нас выручки» — пересчёт при показе главнее, и
 * расхождение называется числом (приём `stock-audit` в BC).
 */
export type CloseSnapshot = {
  currency: string;
  /** Суммы по счетам: ключ — счёт, значения — дебет и кредит. */
  accounts: { account: string; debit: number; credit: number }[];
  /** Сколько документов попало в период на момент закрытия. */
  docs: number;
};

export function parseSnapshot(raw: unknown): CloseSnapshot | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.currency !== "string" || !Array.isArray(obj.accounts)) return null;
  const accounts: CloseSnapshot["accounts"] = [];
  for (const row of obj.accounts) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    if (typeof r.account !== "string" || typeof r.debit !== "number" || typeof r.credit !== "number") continue;
    accounts.push({ account: r.account, debit: r.debit, credit: r.credit });
  }
  return {
    currency: obj.currency,
    accounts,
    docs: typeof obj.docs === "number" ? obj.docs : 0,
  };
}

/**
 * Разошёлся ли пересчёт со снимком. Сравниваем до цента: расхождение означает, что факты
 * периода изменились мимо охранника, и прятать это нельзя.
 */
export function snapshotDrift(
  snapshot: CloseSnapshot | null,
  now: { accounts: { account: string; debit: number; credit: number }[]; docs: number },
): { drifted: boolean; docsBefore: number; docsNow: number } {
  if (!snapshot) return { drifted: false, docsBefore: 0, docsNow: now.docs };
  const key = (row: { account: string; debit: number; credit: number }) =>
    `${row.account}:${row.debit.toFixed(2)}:${row.credit.toFixed(2)}`;
  const before = snapshot.accounts.map(key).sort().join("|");
  const after = now.accounts.map(key).sort().join("|");
  return { drifted: before !== after || snapshot.docs !== now.docs, docsBefore: snapshot.docs, docsNow: now.docs };
}
