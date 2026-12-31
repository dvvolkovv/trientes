import { Prisma } from "@prisma/client";

// Отчёты панели строятся из оборотно-сальдовой ведомости ядра — второго счёта тех же
// чисел нет (у числа один автор). Здесь только раскладка по типам счетов.

const Dec = Prisma.Decimal;
type Dec = Prisma.Decimal;

export type TBRow = {
  code: string; name: string; type: string; postable: boolean; parent: string | null;
  system_key: string | null; opening: string; debit: string; credit: string; closing: string;
};

export type ReportLine = { code: string; name: string; amount: string };
export type ReportBlock = { type: string; lines: ReportLine[]; total: string };

/** Знак «нормальный» для типа: активы и расходы — дебет, остальное — кредит. */
function natural(type: string, debitMinusCredit: Dec): Dec {
  return type === "ASSET" || type === "EXPENSE" ? debitMinusCredit : debitMinusCredit.neg();
}

function block(rows: readonly TBRow[], type: string, value: (r: TBRow) => Dec): ReportBlock {
  const lines = rows
    .filter((r) => r.postable && r.type === type)
    .map((r) => ({ code: r.code, name: r.name, amount: natural(type, value(r)).toString() }))
    .filter((l) => l.amount !== "0");
  const total = lines.reduce((a, l) => a.plus(l.amount), new Dec(0));
  return { type, lines, total: total.toString() };
}

/** Прибыли и убытки за период: обороты доходов и расходов. */
export function profitAndLoss(rows: readonly TBRow[]) {
  const move = (r: TBRow) => new Dec(r.debit).minus(r.credit);
  const income = block(rows, "INCOME", move);
  const expense = block(rows, "EXPENSE", move);
  return { income, expense, result: new Dec(income.total).minus(expense.total).toString() };
}

/**
 * Баланс на дату: остатки на конец. Незакрытый результат (доходы минус расходы) стоит
 * своей строкой в капитале — закрытия года в ядре пока нет, и молча его не прячем.
 */
export function balanceSheet(rows: readonly TBRow[]) {
  const close = (r: TBRow) => new Dec(r.closing);
  const assets = block(rows, "ASSET", close);
  const liabilities = block(rows, "LIABILITY", close);
  const equity = block(rows, "EQUITY", close);
  const inc = block(rows, "INCOME", close);
  const exp = block(rows, "EXPENSE", close);
  const result = new Dec(inc.total).minus(exp.total);
  const right = new Dec(liabilities.total).plus(equity.total).plus(result);
  return {
    assets, liabilities, equity, result: result.toString(),
    totalRight: right.toString(),
    balanced: new Dec(assets.total).equals(right),
  };
}

/** CSV: RFC 4180, BOM, английские заголовки (один словарь на файл и на интеграцию). */
export function csv(header: readonly string[], rows: readonly (readonly (string | number | null)[])[]): string {
  const cell = (v: string | number | null) => {
    let s = v == null ? "" : String(v);
    // Текст, который таблица прочла бы формулой, получает апостроф; число — как есть.
    if (/^[=+@\t\r]/.test(s) || (/^-/.test(s) && !/^-\d+(\.\d+)?$/.test(s))) s = "'" + s;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\ufeff" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
