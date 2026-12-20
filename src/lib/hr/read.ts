/**
 * Чтение табеля (слайс HL): факты собираются из того, что уже записано своими авторами,
 * и в базу не копируются. Правила счёта — в `timesheet.ts`.
 *
 * Пояс берётся тем же `reportTimezone`, что в отчётности CL: один пояс у всех точек — он,
 * разные — UTC, и пояс назван на экране.
 */

import { prisma } from "@/lib/prisma";
import { zonedDayKey, zonedStartOfDay } from "@/lib/reports/period";
import {
  TIMESHEET_MAX_ROWS,
  contractDaysInMonth,
  computeAccrual,
  monthDays,
  totalsOf,
  type Accrual,
  type TimesheetFact,
  type TimesheetTotals,
} from "./timesheet";

export type TimesheetPerson = {
  userId: string;
  username: string | null;
  name: string | null;
  contractId: string | null;
  contractNumber: number | null;
  position: string | null;
  rateAmount: number | null;
  rateCurrency: string | null;
  rateUnit: "HOUR" | "DAY" | "MONTH" | "PERCENT" | null;
  /** Сколько дней месяца действовал договор и был ли он живым весь месяц. */
  contractDays: number;
  fullMonth: boolean;
  facts: TimesheetFact[];
  totals: TimesheetTotals;
  accrual: Accrual;
  /** Хотя бы один источник упёрся в потолок строк — сказано числом (правило BK). */
  truncated: boolean;
};

export type TimesheetView = {
  month: string;
  tz: string;
  mixedTz: boolean;
  people: TimesheetPerson[];
};

/**
 * Табель предприятия за календарный месяц.
 *
 * Люди берутся из договоров (HK), а не из членства: табель считается по договору со
 * ставкой, а членство без договора ставки не имеет вовсе. Договор, не действовавший в
 * этом месяце ни дня, в табель не попадает.
 */
export async function readCompanyTimesheet(input: {
  companyId: string;
  month: string;
  tz: string;
  mixedTz: boolean;
  /** Один человек вместо всех — свой табель на странице договора. */
  userId?: string;
}): Promise<TimesheetView> {
  const { companyId, month, tz } = input;
  const { fromDay, toDay } = monthDays(month);
  const from = zonedStartOfDay(fromDay, tz);
  const to = zonedStartOfDay(nextDay(toDay), tz);

  const contracts = await prisma.employmentContract.findMany({
    where: {
      companyId,
      ...(input.userId ? { userId: input.userId } : {}),
      state: { in: ["ACTIVE", "ENDED"] },
      startDate: { lt: to },
    },
    orderBy: [{ state: "asc" }, { number: "asc" }],
    take: 200,
    select: {
      id: true,
      number: true,
      userId: true,
      position: true,
      rateAmount: true,
      rateCurrency: true,
      rateUnit: true,
      startDate: true,
      lastDay: true,
      endedAt: true,
      user: { select: { id: true, username: true, firstName: true, lastName: true } },
    },
  });

  const people: TimesheetPerson[] = [];
  for (const contract of contracts) {
    const span = contractDaysInMonth({
      month,
      startDay: zonedDayKey(contract.startDate, tz),
      lastDay: contract.lastDay ? zonedDayKey(contract.lastDay, tz) : null,
    });
    if (!span.active) continue;

    const { facts, truncated } = await readFacts({ companyId, userId: contract.userId, from, to, tz });
    const totals = totalsOf(facts);
    const rateAmount = contract.rateAmount ? Number(contract.rateAmount) : null;
    const accrual = computeAccrual({
      rateAmount,
      rateCurrency: contract.rateCurrency,
      rateUnit: contract.rateUnit,
      totals,
      fullMonth: span.fullMonth,
    });

    const name = [contract.user.firstName, contract.user.lastName].filter(Boolean).join(" ").trim();
    people.push({
      userId: contract.userId,
      username: contract.user.username,
      name: name || null,
      contractId: contract.id,
      contractNumber: contract.number,
      position: contract.position,
      rateAmount,
      rateCurrency: contract.rateCurrency,
      rateUnit: contract.rateUnit,
      contractDays: span.days,
      fullMonth: span.fullMonth,
      facts,
      totals,
      accrual,
      truncated,
    });
  }

  return { month, tz, mixedTz: input.mixedTz, people };
}

function nextDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1, d + 1));
  return at.toISOString().slice(0, 10);
}

/**
 * Факты одного человека за период. Пять источников, и ни один из них табель не правит:
 * занятия (DI) знают длительность, задачи (BF), акты (DE) и чеки (CK) — нет, и выдумывать
 * её нельзя (правило BD). Ручная отметка (`WorkEntry`) — единственная своя строка.
 */
async function readFacts(input: {
  companyId: string;
  userId: string;
  from: Date;
  to: Date;
  tz: string;
}): Promise<{ facts: TimesheetFact[]; truncated: boolean }> {
  const { companyId, userId, from, to, tz } = input;
  const fromDay = zonedDayKey(from, tz);
  const toDay = zonedDayKey(new Date(to.getTime() - 1), tz);

  const [entries, slots, tasks, orders, sales] = await Promise.all([
    prisma.workEntry.findMany({
      where: { companyId, userId, day: { gte: fromDay, lte: toDay } },
      orderBy: { day: "asc" },
      take: TIMESHEET_MAX_ROWS,
      select: { day: true, minutes: true, note: true },
    }),
    prisma.classSlot.findMany({
      where: {
        companyId,
        instructorUserId: userId,
        status: "SCHEDULED",
        startsAt: { gte: from, lt: to },
      },
      orderBy: { startsAt: "asc" },
      take: TIMESHEET_MAX_ROWS,
      select: { id: true, startsAt: true, endsAt: true, product: { select: { name: true, slug: true } } },
    }),
    prisma.companyTask.findMany({
      where: {
        companyId,
        status: "DONE",
        closedAt: { gte: from, lt: to },
        OR: [{ takenById: userId }, { assigneeId: userId }],
      },
      orderBy: { closedAt: "asc" },
      take: TIMESHEET_MAX_ROWS,
      select: { id: true, title: true, closedAt: true },
    }),
    prisma.serviceOrder.findMany({
      where: { companyId, specialistUserId: userId, actSignedAt: { gte: from, lt: to } },
      orderBy: { actSignedAt: "asc" },
      take: TIMESHEET_MAX_ROWS,
      select: { id: true, number: true, title: true, actSignedAt: true },
    }),
    prisma.sale.findMany({
      where: { companyId, createdById: userId, status: "COMPLETED", createdAt: { gte: from, lt: to } },
      orderBy: { createdAt: "asc" },
      take: TIMESHEET_MAX_ROWS,
      select: { id: true, number: true, total: true, currency: true, createdAt: true },
    }),
  ]);

  const facts: TimesheetFact[] = [];

  for (const entry of entries) {
    facts.push({
      source: "manual",
      day: entry.day,
      minutes: entry.minutes,
      amount: null,
      label: "",
      note: entry.note,
    });
  }

  for (const slot of slots) {
    const minutes = Math.max(0, Math.round((slot.endsAt.getTime() - slot.startsAt.getTime()) / 60000));
    facts.push({
      source: "class",
      day: zonedDayKey(slot.startsAt, tz),
      minutes,
      amount: null,
      label: slot.product.name,
      href: `/product/${slot.product.slug}#schedule`,
    });
  }

  for (const task of tasks) {
    facts.push({
      source: "task",
      day: zonedDayKey(task.closedAt as Date, tz),
      minutes: null,
      amount: null,
      label: task.title,
    });
  }

  for (const order of orders) {
    facts.push({
      source: "order",
      day: zonedDayKey(order.actSignedAt as Date, tz),
      minutes: null,
      amount: null,
      label: `#${order.number} ${order.title}`,
    });
  }

  for (const sale of sales) {
    facts.push({
      source: "sale",
      day: zonedDayKey(sale.createdAt, tz),
      minutes: null,
      amount: Number(sale.total),
      label: `#${sale.number} · ${String(sale.total)} ${sale.currency}`,
    });
  }

  facts.sort((a, b) => (a.day === b.day ? a.source.localeCompare(b.source) : a.day.localeCompare(b.day)));

  const truncated =
    entries.length >= TIMESHEET_MAX_ROWS ||
    slots.length >= TIMESHEET_MAX_ROWS ||
    tasks.length >= TIMESHEET_MAX_ROWS ||
    orders.length >= TIMESHEET_MAX_ROWS ||
    sales.length >= TIMESHEET_MAX_ROWS;

  return { facts, truncated };
}
