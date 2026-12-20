/**
 * Состояние закрытых месяцев для экранов (слайс HO).
 *
 * Своих правил тут нет: месяц считает `period.ts`, итоги — `readJournal` (HJ), пояс —
 * `reportTimezone` (CL). Второй способ прочесть то же число однажды разошёлся бы с
 * экраном раздела (урок BX о двух сборках одной витрины).
 */
import { prisma } from "@/lib/prisma";
import { closableMonths, monthKey, parseSnapshot, type CloseSnapshot } from "@/lib/accounting/period";

export type ClosedPeriodRow = {
  month: string;
  closedAt: Date;
  closedBy: string | null;
  note: string | null;
  currency: string;
  snapshot: CloseSnapshot | null;
  reopenedAt: Date | null;
  reopenedBy: string | null;
  reopenReason: string | null;
};

export type PeriodsView = {
  /** Закрытые и открытые обратно месяцы, свежие первыми. */
  rows: ClosedPeriodRow[];
  /** Месяцы, которые ещё можно закрыть (завершившиеся и не закрытые). */
  closable: string[];
  /** Текущий месяц в поясе предприятия — его закрыть нельзя, и это сказано словами. */
  currentMonth: string;
};

export async function readPeriods(companyId: string, tz: string, now = new Date()): Promise<PeriodsView> {
  const rows = await prisma.accountingPeriodClose.findMany({
    where: { companyId },
    orderBy: { month: "desc" },
    take: 36,
    select: {
      month: true,
      closedAt: true,
      note: true,
      currency: true,
      snapshot: true,
      reopenedAt: true,
      reopenReason: true,
      closedBy: { select: { username: true, name: true } },
      reopenedBy: { select: { username: true, name: true } },
    },
  });

  // Наружу человек виден `@именем-входа` (решение BT).
  const who = (u: { username: string | null; name: string | null } | null) =>
    u?.username ? `@${u.username}` : u?.name ?? null;

  const view: ClosedPeriodRow[] = rows.map((r) => ({
    month: r.month,
    closedAt: r.closedAt,
    closedBy: who(r.closedBy),
    note: r.note,
    currency: r.currency,
    snapshot: parseSnapshot(r.snapshot),
    reopenedAt: r.reopenedAt,
    reopenedBy: who(r.reopenedBy),
    reopenReason: r.reopenReason,
  }));

  const closedNow = view.filter((r) => !r.reopenedAt).map((r) => r.month);
  return {
    rows: view,
    closable: closableMonths(now, tz, closedNow),
    currentMonth: monthKey(now, tz),
  };
}
