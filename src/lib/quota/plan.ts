/**
 * Что прогону можно прямо сейчас: прочитать расход и посчитать бюджет.
 *
 * Отдельно от `budget.ts` потому, что тот — чистый счёт без Redis, и таким он
 * проверяется тестом; отдельно от `ledger.ts` потому, что тот не знает про
 * реестр служб.
 */

import {
  runBudget,
  visitorBudget,
  type QuotaService,
  type RunBudgetReason,
  type VisitorBudgetReason,
} from "./budget";
import { readSpend } from "./ledger";

type RedisLike = Parameters<typeof readSpend>[0];

export type RunPlanReason = RunBudgetReason | "no_ledger";

export type RunPlan = { allowed: boolean; calls: number; reason: RunPlanReason };

export async function planRun(
  redis: RedisLike,
  service: QuotaService,
  opts: { runsPerDay: number; fixedCostPerRun: number; perRunCap: number; now?: Date },
): Promise<RunPlan> {
  const now = opts.now ?? new Date();
  const spend = await readSpend(redis, service.key, now);
  // Нет счётчика — остаток неизвестен, и фон не идёт. Посетителю в такой же беде
  // мы не отказываем (его запросов единицы, и отказ ему — пустая страница), а
  // прогон подождёт час: запас считается месяцем. Эта асимметрия и есть броня
  // живых страниц, о которой просил владелец.
  if (!spend) return { allowed: false, calls: 0, reason: "no_ledger" };

  const b = runBudget({
    service,
    bgSpentMonth: spend.bgMonth,
    bgSpentToday: spend.bgToday,
    uiSpentMonth: spend.uiMonth,
    runsPerDay: opts.runsPerDay,
    fixedCostPerRun: opts.fixedCostPerRun,
    perRunCap: opts.perRunCap,
    now,
  });
  return { allowed: b.allowed, calls: b.calls, reason: b.reason };
}

export type VisitorPlanReason = VisitorBudgetReason | "no_ledger";

export type VisitorPlan = { allowed: boolean; reason: VisitorPlanReason };

/**
 * Можно ли странице дозаказать свежие числа у чужой службы.
 *
 * Асимметрия к `planRun` намеренная и она же — вся броня. Нет счётчика — **фон
 * не идёт, а посетитель идёт**: прогон подождёт час, а страница без дозаказа
 * покажет человеку числа из базы со своим штампом, и запирать ему дверь из-за
 * нашего кэша незачем (то же решение у капчи в AR: «Redis лёг — дверь не
 * запираем»).
 *
 * Выбранная доля суток, наоборот, дозаказ останавливает: иначе роботы, идущие
 * по каталогу, доводят месячный запас до стены — а стена останавливает и фон, и
 * дозаказ сразу.
 */
export async function planVisitorCall(
  redis: RedisLike,
  service: QuotaService,
  now: Date = new Date(),
): Promise<VisitorPlan> {
  const spend = await readSpend(redis, service.key, now);
  if (!spend) return { allowed: true, reason: "no_ledger" };
  const v = visitorBudget({ service, uiSpentToday: spend.uiToday, now });
  return { allowed: v.allowed, reason: v.reason };
}
