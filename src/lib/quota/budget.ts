/**
 * Сколько вызовов чужой службы нам можно и сколько осталось — чистым счётом,
 * без Redis и без Prisma.
 *
 * Зачем файл. 19 ноября запас CoinPaprika кончился на середине месяца, и узнали
 * мы это тем, что страница биржи стала отдаваться 50 секунд, а веб падал по
 * памяти. Уборка BH сбила расход, но сбила его **пришпиленным числом** —
 * `detailCallBudget: 11`. Пришпиленное число не знает ни про остаток месяца, ни
 * про то, сколько в этом месяце прочитали живые страницы: оно одинаково и в
 * первый день, и в последний.
 *
 * Здесь остаток делится сам. Два числа хранятся раздельно и путать их нельзя:
 * **запас службы** (месячный, её) и **доля фона** (наша, суточная). Сложи их — и
 * дневной всплеск посетителей выглядел бы как перерасход прогонов, а прогоны —
 * как нагрузку посетителей.
 */

export type QuotaScope = "bg" | "ui";

export type QuotaService = {
  /** Ключ в счётчике и в отчёте. */
  key: string;
  /** Как служба называется человеку. */
  label: string;
  /** Месячный запас самой службы. null — месячного запаса нет вовсе. */
  upstreamMonthly: number | null;
  /**
   * Наш запас на месяц — **ниже настоящего**: служба считает по адресу, то есть
   * вместе с тем, чего мы не видим (ручной запрос с той же машины, запросы до
   * появления счётчика), а запись на пути посетителя не ожидается. Наше число —
   * нижняя граница истраченного, и разница должна помещаться в зазор.
   */
  monthlyBudget: number | null;
  /** Доля месячного запаса, оставленная живым страницам (0..1). */
  visitorReserve: number;
  /**
   * Предел фона на сутки. У службы без месячного запаса это единственный предел,
   * и он **наш собственный** — защита от разгона в цикле, а не её правило.
   */
  dailyBackgroundCap: number | null;
};

/** Реестр служб — в коде, как лист проверок в AP и лестница уровней в BD. */
export const QUOTA_SERVICES = {
  coinpaprika: {
    key: "coinpaprika",
    label: "CoinPaprika",
    upstreamMonthly: 20_000,
    monthlyBudget: 16_000,
    // Половина, а не четверть: четверть была догадкой, а живой расход 2 декабря
    // дал страницам 378 вызовов в сутки против брони 129. Половина — 266 в
    // сутки страницам и столько же фону: круг подробностей по 542 биржам фон
    // проходит за двое суток, и этого довольно (карточка несёт свой штамп).
    visitorReserve: 0.5,
    dailyBackgroundCap: null,
  },
  coingecko: {
    key: "coingecko",
    label: "CoinGecko",
    upstreamMonthly: null,
    monthlyBudget: null,
    visitorReserve: 0,
    // Поднят с 600 ради обхода подробностей бирж (слайс CZ): он снимает дозаказ
    // с платной CoinPaprika, но добавляет ≈480 вызовов в сутки к прежним ≈515.
    // Месячного запаса у службы нет вовсе, предел наш собственный — защита от
    // разгона в цикле, а 1200 в сутки это 0,8 запроса в минуту.
    dailyBackgroundCap: 1_200,
  },
  coinlore: {
    key: "coinlore",
    label: "Coinlore",
    upstreamMonthly: null,
    monthlyBudget: null,
    visitorReserve: 0,
    dailyBackgroundCap: 400,
  },
  defillama: {
    key: "defillama",
    label: "DefiLlama",
    upstreamMonthly: null,
    monthlyBudget: null,
    visitorReserve: 0,
    dailyBackgroundCap: 200,
  },
} as const satisfies Record<string, QuotaService>;

export type QuotaServiceKey = keyof typeof QUOTA_SERVICES;

/** Все окна считаются по UTC: сервер и счётчик обязаны делить одни сутки. */
export function daysInMonth(now: Date): number {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
}

/** Сутки до конца месяца, считая сегодняшние. */
export function daysLeftInMonth(now: Date): number {
  return daysInMonth(now) - now.getUTCDate() + 1;
}

/** Прошедшие сутки месяца, считая сегодняшние: делитель прогноза. */
export function daysElapsedInMonth(now: Date): number {
  return now.getUTCDate();
}

/** Прогонов до конца суток, считая текущий час. */
export function runsLeftToday(now: Date, runsPerDay: number): number {
  if (runsPerDay <= 1) return 1;
  const perHour = runsPerDay / 24;
  const hoursLeft = 24 - now.getUTCHours();
  return Math.max(1, Math.round(hoursLeft * perHour));
}

/** Доля фона на месяц: наш запас минус броня живым страницам. */
export function backgroundMonthlyAllowance(service: QuotaService): number | null {
  if (service.monthlyBudget === null) return null;
  return Math.floor(service.monthlyBudget * (1 - service.visitorReserve));
}

/**
 * Сколько фон может истратить за сегодня.
 *
 * Два предела, и берётся **меньший**: ровная доля (вся месячная доля, делённая
 * на сутки месяца) и остаток, делённый на сутки до конца месяца.
 *
 * Ровная доля — не украшение, а защита, и нашлась она живым прогоном. Счётчик
 * заводится в какой-то день, а не первого числа: 20 ноября он показал ноль
 * истраченного при настоящем расходе больше двадцати тысяч (запас кончился
 * девятнадцатого). «Остаток ÷ сутки до конца месяца» на таком счётчике выдал
 * 1090 вызовов за день вместо 400 — то есть **бюджет сам нагонял расход** и
 * сжёг бы остаток за трое суток. То же самое случилось бы после очистки Redis
 * или суток простоя прогона: наверстывание и есть то, что жжёт запас.
 */
export function dailyBackgroundAllowance(service: QuotaService, bgSpentMonth: number, now: Date): number {
  const monthly = backgroundMonthlyAllowance(service);
  if (monthly === null) return service.dailyBackgroundCap ?? 0;
  const even = Math.floor(monthly / daysInMonth(now));
  const left = Math.max(0, monthly - bgSpentMonth);
  const byRemainder = Math.floor(left / daysLeftInMonth(now));
  const byMonth = Math.min(even, byRemainder);
  return service.dailyBackgroundCap === null ? byMonth : Math.min(byMonth, service.dailyBackgroundCap);
}

/**
 * Суточная доля живых страниц: бронь месяца, делённая на сутки месяца.
 *
 * Зачем предел тому, кого мы охраняем. Броня посетителям была назначена долей
 * (25 %) и ничем не держалась: фон сидел в своей доле, а дозаказ страниц шёл
 * без счёта — 2 декабря он съел 378 вызовов за сутки при брони 129, и отчёт
 * честно сказал «запас кончится 21 декабря». Разбор лога показал, кто читает:
 * из 1012 показов страниц бирж 450 сделал один ИИ-краулер (`KeenableBot`), ещё
 * 170 — SEO-пауки и прочие роботы, то есть **две трети нашего платного запаса
 * жгли роботы**, обходящие каталог из 542 бирж.
 *
 * Предел не отказывает человеку: у страницы уже есть числа из базы со своим
 * штампом времени, и доля, выбранная до конца суток, означает ровно то же, что
 * молчание службы (`exchange-fresh` его уже умеет). Стена месяца, наоборот,
 * останавливает **и** дозаказ, **и** фон — то есть каталог умирает на десять
 * суток. Поэтому предел лучше стены.
 *
 * Служба без месячного запаса доли не имеет: там предел — частота, а не месяц,
 * и выдумывать ей наш месячный счёт незачем.
 */
export function dailyVisitorAllowance(service: QuotaService, now: Date): number | null {
  if (service.monthlyBudget === null) return null;
  return Math.floor((service.monthlyBudget * service.visitorReserve) / daysInMonth(now));
}

export type VisitorBudgetReason = "ok" | "visitor_cap";

export type VisitorBudget = {
  /** Можно ли дозаказать свежие числа у чужой службы прямо сейчас. */
  allowed: boolean;
  /** Сколько вызовов дозаказа осталось на сегодня; null — предела нет. */
  left: number | null;
  reason: VisitorBudgetReason;
};

/** Можно ли странице дозаказать свежие числа: доля суток ещё не выбрана. */
export function visitorBudget(args: {
  service: QuotaService;
  uiSpentToday: number;
  now: Date;
}): VisitorBudget {
  const daily = dailyVisitorAllowance(args.service, args.now);
  if (daily === null) return { allowed: true, left: null, reason: "ok" };
  const left = Math.max(0, daily - args.uiSpentToday);
  return left > 0 ? { allowed: true, left, reason: "ok" } : { allowed: false, left: 0, reason: "visitor_cap" };
}

export type RunBudgetReason = "ok" | "budget_spent" | "daily_cap" | "no_room";

export type RunBudget = {
  /** Можно ли прогону звонить вообще. */
  allowed: boolean;
  /** Сколько вызовов сверх постоянной цены прогона он может сделать. */
  calls: number;
  reason: RunBudgetReason;
};

/**
 * Сколько вызовов отдать одному прогону. `fixedCostPerRun` — то, что прогон
 * тратит всегда (у обхода каталога это один запрос списка): его цена снимается
 * с бюджета первой, иначе прогон с нулевой долей всё равно звонил бы разок.
 */
export function runBudget(args: {
  service: QuotaService;
  bgSpentMonth: number;
  bgSpentToday: number;
  uiSpentMonth: number;
  runsPerDay: number;
  fixedCostPerRun: number;
  perRunCap: number;
  now: Date;
}): RunBudget {
  const { service, bgSpentMonth, bgSpentToday, uiSpentMonth, runsPerDay, fixedCostPerRun, perRunCap, now } = args;

  // Жёсткая граница: весь наш запас истрачен — остаток до настоящего потолка
  // принадлежит живым страницам, и фон молчит, даже не выбрав своей доли.
  if (service.monthlyBudget !== null && bgSpentMonth + uiSpentMonth >= service.monthlyBudget) {
    return { allowed: false, calls: 0, reason: "budget_spent" };
  }

  const daily = dailyBackgroundAllowance(service, bgSpentMonth, now);
  const leftToday = daily - bgSpentToday;
  if (leftToday <= 0) {
    return { allowed: false, calls: 0, reason: service.monthlyBudget === null ? "daily_cap" : "no_room" };
  }

  const perRun = Math.floor(leftToday / runsLeftToday(now, runsPerDay)) - fixedCostPerRun;
  if (perRun < 0) return { allowed: leftToday > fixedCostPerRun, calls: 0, reason: "no_room" };
  return { allowed: true, calls: Math.min(perRun, perRunCap), reason: "ok" };
}

/** Расход к концу месяца по нынешнему темпу. */
export function projectedMonthSpend(spentMonth: number, now: Date): number {
  const elapsed = daysElapsedInMonth(now);
  if (elapsed <= 0) return spentMonth;
  return Math.round((spentMonth / elapsed) * daysInMonth(now));
}

export type BudgetVerdict = {
  /** `quiet` — в отчёт не идёт: двадцать одинаковых строк перестают читать (AA). */
  level: "quiet" | "loud";
  spent: number;
  budget: number | null;
  remaining: number | null;
  projected: number;
  /** Дата, на которую запас кончится при нынешнем темпе. null — не кончится. */
  exhaustsOn: Date | null;
};

/** Доля запаса, после которой строка печатается всегда. */
export const VERDICT_LOUD_SHARE = 0.5;

/**
 * Доля **суточной** доли фона, после которой строка печатается у службы без
 * месячного запаса.
 *
 * У такой службы (CoinGecko, Coinlore, DefiLlama) запаса нет вовсе — ограничена
 * только частота, — поэтому сравнивать с запасом нечего, а сравнивать с долей
 * **сумму фона и страниц** нельзя: доли у страниц там нет по построению, и
 * дневной всплеск посетителей выглядел бы как перерасход прогонов (правило BL:
 * два счётчика и два окна, путать нельзя). Беда у такой службы одна и
 * наблюдаемая: **фон выбрал свою суточную долю**, то есть прогоны начали
 * упираться и отставать. Это и печатаем.
 */
export const VERDICT_LOUD_DAY_SHARE = 0.9;

/**
 * Прогноз расхода, считая, что пределы будут действовать.
 *
 * Чистый темп прошедших суток врёт, когда пределы только что появились: 2
 * декабря темп первых суток (без предела у дозаказа) обещал 23 839 и стену
 * 21-го числа, хотя с этого дня расход упирается в доли. Верхняя граница суток —
 * **ровная доля месяца**: сумма доли фона и доли страниц её не превышает по
 * построению, потому что обе выведены из одного запаса.
 *
 * Берём меньшее из двух прогнозов: пределы не дают темпу пугать стеной, которой
 * не будет, а малый расход остаётся малым — иначе прогноз сам дотягивал бы его
 * до предела (двадцать ровных строк в отчёте перестают читать, правило AA).
 */
export function cappedMonthProjection(service: QuotaService, spentMonth: number, now: Date): number {
  const byPace = projectedMonthSpend(spentMonth, now);
  if (service.monthlyBudget === null) return byPace;
  const perDayCap = Math.floor(service.monthlyBudget / daysInMonth(now));
  return Math.min(byPace, spentMonth + daysLeftInMonth(now) * perDayCap);
}

/**
 * Расход, как его читает счётчик (`readSpend`). Тип структурный нарочно: имена
 * полей те же, что в счётчике, — второе имя одному числу в проекте уже однажды
 * расходилось (болезнь BQ).
 */
export type QuotaSpend = { bgMonth: number; uiMonth: number; bgToday: number };

export function budgetVerdict(service: QuotaService, spend: QuotaSpend, now: Date): BudgetVerdict {
  const spentMonth = spend.bgMonth + spend.uiMonth;
  const budget = service.monthlyBudget;
  const projected = cappedMonthProjection(service, spentMonth, now);
  const remaining = budget === null ? null : Math.max(0, budget - spentMonth);

  let exhaustsOn: Date | null = null;
  if (budget !== null && spentMonth > 0) {
    // Дата стены считается по тому же прогнозу, что напечатан рядом: две разные
    // скорости в одной строке читаются как ошибка счёта.
    const perDay = (projected - spentMonth) / Math.max(1, daysLeftInMonth(now));
    const daysToWall = perDay > 0 ? Math.ceil((budget - spentMonth) / perDay) : Number.POSITIVE_INFINITY;
    const day = daysElapsedInMonth(now) + daysToWall;
    if (day <= daysInMonth(now)) exhaustsOn = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day));
  }

  const loud =
    budget !== null
      ? spentMonth >= budget * VERDICT_LOUD_SHARE || projected > budget
      : service.dailyBackgroundCap !== null &&
        spend.bgToday >= service.dailyBackgroundCap * VERDICT_LOUD_DAY_SHARE;

  return { level: loud ? "loud" : "quiet", spent: spentMonth, budget, remaining, projected, exhaustsOn };
}
