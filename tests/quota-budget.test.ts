import { describe, expect, it } from "vitest";

import {
  QUOTA_SERVICES,
  backgroundMonthlyAllowance,
  budgetVerdict,
  dailyBackgroundAllowance,
  dailyVisitorAllowance,
  daysInMonth,
  daysLeftInMonth,
  projectedMonthSpend,
  runBudget,
  runsLeftToday,
  visitorBudget,
} from "@/lib/quota/budget";

/** Ноябрь 2026 — тридцать суток; все окна считаются по UTC. */
const nov = (d: number, h = 0) => new Date(Date.UTC(2026, 10, d, h, 0, 0));

/** Расход одним числом: разбивка в этих проверках не важна. */
const spend = (month: number) => ({ bgMonth: month, uiMonth: 0, bgToday: 0 });

describe("реестр служб", () => {
  it("у CoinPaprika наш запас ниже настоящего", () => {
    const cp = QUOTA_SERVICES.coinpaprika;
    expect(cp.upstreamMonthly).toBe(20_000);
    expect(cp.monthlyBudget).toBe(16_000);
    expect(cp.monthlyBudget).toBeLessThan(cp.upstreamMonthly);
  });

  it("у службы без месячного запаса предел суточный и он наш", () => {
    expect(QUOTA_SERVICES.coingecko.upstreamMonthly).toBeNull();
    // Поднят с 600 ради обхода подробностей бирж (слайс CZ): фон тратил ≈515, а
    // круг по 410 биржам добавляет ≈480. Месячного запаса у службы нет, и 1200 в
    // сутки — это 0,8 запроса в минуту.
    expect(QUOTA_SERVICES.coingecko.dailyBackgroundCap).toBe(1_200);
  });
});

describe("календарь", () => {
  it("сутки месяца и остаток считаются по UTC", () => {
    expect(daysInMonth(nov(20))).toBe(30);
    expect(daysLeftInMonth(nov(20))).toBe(11);
    expect(daysLeftInMonth(nov(30))).toBe(1);
  });

  it("прогонов до конца суток считается от часа", () => {
    expect(runsLeftToday(nov(20, 0), 24)).toBe(24);
    expect(runsLeftToday(nov(20, 23), 24)).toBe(1);
    expect(runsLeftToday(nov(20, 12), 1)).toBe(1);
  });
});

describe("доли", () => {
  it("доля фона на месяц — запас минус броня посетителям", () => {
    expect(backgroundMonthlyAllowance(QUOTA_SERVICES.coinpaprika)).toBe(8_000);
  });

  it("суточная доля — остаток, делённый на сутки до конца месяца", () => {
    expect(dailyBackgroundAllowance(QUOTA_SERVICES.coinpaprika, 0, nov(1))).toBe(266);
    expect(dailyBackgroundAllowance(QUOTA_SERVICES.coinpaprika, 7_000, nov(20))).toBe(90);
  });

  it("ровная доля не даёт бюджету нагонять расход", () => {
    // Счётчик заведён 20-го и показывает ноль, хотя месяц уже прожит: «остаток
    // ÷ сутки до конца» выдал бы 1090 за день (живой прогон 20 ноября).
    expect(dailyBackgroundAllowance(QUOTA_SERVICES.coinpaprika, 0, nov(20))).toBe(266);
    expect(dailyBackgroundAllowance(QUOTA_SERVICES.coinpaprika, 0, nov(30))).toBe(266);
  });

  it("истраченная доля даёт ноль, а не отрицательное число", () => {
    expect(dailyBackgroundAllowance(QUOTA_SERVICES.coinpaprika, 99_999, nov(20))).toBe(0);
  });
});

describe("runBudget", () => {
  const base = { bgSpentToday: 0, uiSpentMonth: 0, runsPerDay: 24, fixedCostPerRun: 1, perRunCap: 25 };

  it("месяц начался, прогон почасовой", () => {
    const b = runBudget({ ...base, service: QUOTA_SERVICES.coinpaprika, bgSpentMonth: 0, now: nov(1, 0) });
    expect(b.allowed).toBe(true);
    expect(b.calls).toBe(10); // 266 на сутки ÷ 24 прогона = 11, минус вызов списка
  });

  it("падает после тяжёлого дня посетителей", () => {
    const b = runBudget({ ...base, service: QUOTA_SERVICES.coinpaprika, bgSpentMonth: 11_900, bgSpentToday: 80, now: nov(20, 12) });
    expect(b.calls).toBe(0);
  });

  it("жёсткая граница: истрачено всё вместе — фон молчит", () => {
    const b = runBudget({ ...base, service: QUOTA_SERVICES.coinpaprika, bgSpentMonth: 8_000, uiSpentMonth: 8_000, now: nov(10, 0) });
    expect(b.allowed).toBe(false);
    expect(b.calls).toBe(0);
    expect(b.reason).toBe("budget_spent");
  });

  it("потолок прогона не перешагивается даже при пустом месяце", () => {
    const b = runBudget({
      ...base,
      service: { ...QUOTA_SERVICES.coinpaprika, monthlyBudget: 1_000_000 },
      bgSpentMonth: 0,
      now: nov(1, 0),
    });
    expect(b.calls).toBe(25);
  });

  it("служба без месячного запаса меряется суточным пределом", () => {
    const b = runBudget({
      ...base,
      service: QUOTA_SERVICES.coingecko,
      bgSpentMonth: 0,
      bgSpentToday: 1_200,
      runsPerDay: 144,
      perRunCap: 5,
      now: nov(20, 12),
    });
    expect(b.allowed).toBe(false);
    expect(b.reason).toBe("daily_cap");
  });
});

describe("прогноз и вердикт", () => {
  it("прогноз месяца считается по прошедшим суткам", () => {
    expect(projectedMonthSpend(1_000, nov(10, 12))).toBe(3_000);
    expect(projectedMonthSpend(0, nov(1, 0))).toBe(0);
  });

  it("у службы без месячного запаса громко только когда фон выбрал суточную долю", () => {
    // Сумма фона и страниц у CoinGecko вдвое выше месячной доли фона — и это не
    // беда: доли у страниц там нет вовсе, а предел у службы только по частоте.
    const quiet = budgetVerdict(
      QUOTA_SERVICES.coingecko,
      { bgMonth: 10_000, uiMonth: 18_000, bgToday: 300 },
      nov(10, 12),
    );
    expect(quiet.level).toBe("quiet");
    // Фон упёрся в свою суточную долю — прогоны начали отставать, и об этом надо сказать.
    const loud = budgetVerdict(
      QUOTA_SERVICES.coingecko,
      { bgMonth: 10_000, uiMonth: 0, bgToday: 1_150 },
      nov(10, 12),
    );
    expect(loud.level).toBe("loud");
  });

  it("молчит, пока расход мал", () => {
    expect(budgetVerdict(QUOTA_SERVICES.coinpaprika, spend(1_000), nov(10, 12)).level).toBe("quiet");
  });

  it("говорит, когда истрачено больше половины", () => {
    const v = budgetVerdict(QUOTA_SERVICES.coinpaprika, spend(9_000), nov(20, 12));
    expect(v.level).toBe("loud");
    expect(v.spent).toBe(9_000);
    expect(v.remaining).toBe(7_000);
  });

  it("предупреждает о стене с датой", () => {
    const v = budgetVerdict(QUOTA_SERVICES.coinpaprika, spend(8_000), nov(10, 12));
    expect(v.level).toBe("loud");
    // Темп обещал 24 000, но пределы держат суточный расход в ровной доле:
    // 8 000 + 21 сутки × floor(16000/30).
    expect(v.projected).toBe(19_193);
    expect(v.exhaustsOn?.toISOString().slice(0, 10)).toBe("2026-11-26");
  });
});

describe("суточная доля живых страниц", () => {
  it("бронь делится на сутки месяца", () => {
    // 16 000 × 0,5 = 8 000 на месяц, ноябрь — 30 суток.
    expect(dailyVisitorAllowance(QUOTA_SERVICES.coinpaprika, nov(10, 12))).toBe(266);
  });

  it("у службы без месячного запаса доли нет: там предел только по частоте", () => {
    expect(dailyVisitorAllowance(QUOTA_SERVICES.coingecko, nov(10, 12))).toBeNull();
  });

  it("дозаказ идёт, пока доля не выбрана", () => {
    const v = visitorBudget({ service: QUOTA_SERVICES.coinpaprika, uiSpentToday: 100, now: nov(10, 12) });
    expect(v.allowed).toBe(true);
    expect(v.reason).toBe("ok");
    expect(v.left).toBe(166);
  });

  it("доля выбрана — дозаказа нет, и страница отдаётся числами из базы", () => {
    const v = visitorBudget({ service: QUOTA_SERVICES.coinpaprika, uiSpentToday: 266, now: nov(10, 12) });
    expect(v.allowed).toBe(false);
    expect(v.reason).toBe("visitor_cap");
    expect(v.left).toBe(0);
  });

  it("служба без месячного запаса дозаказ не ограничивает", () => {
    const v = visitorBudget({ service: QUOTA_SERVICES.coingecko, uiSpentToday: 10_000, now: nov(10, 12) });
    expect(v.allowed).toBe(true);
    expect(v.reason).toBe("ok");
  });
});

describe("прогноз с учётом пределов", () => {
  it("берёт меньшее из темпового и предельного прогноза", () => {
    // Темп первых суток был выше пределов (у дозаказа их не было вовсе), и
    // чистый темп обещал стену 21-го числа. С пределами расход упирается в
    // ровную долю месяца — сумма долей фона и страниц её не превышает.
    const v = budgetVerdict(QUOTA_SERVICES.coinpaprika, spend(1_500), nov(2, 21));
    expect(projectedMonthSpend(1_500, nov(2, 21))).toBe(22_500);
    // 1500 + 29 суток × floor(16000/30) = 1500 + 29 × 533
    expect(v.projected).toBe(16_957);
    expect(v.exhaustsOn?.toISOString().slice(0, 10)).toBe("2026-11-30");
  });

  it("малый расход прогноза не завышает: берётся темп", () => {
    const v = budgetVerdict(QUOTA_SERVICES.coinpaprika, spend(300), nov(10, 12));
    expect(v.projected).toBe(900);
    expect(v.level).toBe("quiet");
  });

  it("у службы без месячного запаса прогноз остаётся темповым", () => {
    const v = budgetVerdict(QUOTA_SERVICES.coingecko, spend(3_000), nov(2, 12));
    expect(v.projected).toBe(45_000);
  });
});
