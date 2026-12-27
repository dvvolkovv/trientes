/**
 * Время занятий блоками «дни недели + с — до» (слайс IY).
 *
 * Студия думает о расписании так: «в будни вечером одно время, в выходные утром другое».
 * Поэтому экран создания занятия задаёт его **блоками**, а не одной строкой «время и
 * длительность»: у блока свои дни, своё «с» и «до» и своё число мест. Каждый блок
 * становится одной серией тем же действием, что и раньше (`createClassSlots`, DI) —
 * второго способа ставить слоты нет (правило BI).
 *
 * Длительность отдельно не спрашивается: она **выводится** из «с» и «до», и у числа один
 * автор. Пересечение двух блоков в один день — ошибка, о которой экран говорит словами;
 * выход за часы работы зала — только предупреждение (бывают ранние и поздние классы).
 */
import { MAX_CAPACITY, WEEKDAY_KEYS, type WeekdayKey } from "@/lib/classes/rules";

export type TimeBlock = { days: WeekdayKey[]; from: string; to: string; seats: string };

export const MAX_BLOCKS = 8;

/** «18:30» → 1110; негодная запись — `null`. Пускаем «9:00» и «09:00». */
export function clockMinutes(raw: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** Длительность блока в минутах; «до» не позже «с» — `null`, а не ноль и не сутки. */
export function blockMinutes(b: Pick<TimeBlock, "from" | "to">): number | null {
  const a = clockMinutes(b.from);
  const z = clockMinutes(b.to);
  if (a === null || z === null || z <= a) return null;
  return z - a;
}

export type BlockReason = "days_empty" | "time_invalid" | "end_before_start" | "seats_invalid";

/** Что не так с блоком — первым делом то, что человек увидит сверху вниз. */
export function blockProblem(b: TimeBlock): BlockReason | null {
  if (b.days.length === 0) return "days_empty";
  if (clockMinutes(b.from) === null || clockMinutes(b.to) === null) return "time_invalid";
  if (blockMinutes(b) === null) return "end_before_start";
  const seats = Number(b.seats);
  if (!Number.isInteger(seats) || seats < 1 || seats > MAX_CAPACITY) return "seats_invalid";
  return null;
}

/** Дни, в которые два годных блока пересекаются по времени. */
export function overlappingDays(blocks: readonly TimeBlock[]): WeekdayKey[] {
  const out: WeekdayKey[] = [];
  for (const day of WEEKDAY_KEYS) {
    const ranges = blocks
      .filter((b) => b.days.includes(day) && blockMinutes(b) !== null)
      .map((b) => [clockMinutes(b.from)!, clockMinutes(b.to)!] as const);
    let clash = false;
    for (let i = 0; i < ranges.length && !clash; i += 1) {
      for (let j = i + 1; j < ranges.length; j += 1) {
        if (ranges[i][0] < ranges[j][1] && ranges[j][0] < ranges[i][1]) {
          clash = true;
          break;
        }
      }
    }
    if (clash) out.push(day);
  }
  return out;
}

/**
 * Дни, разбитые на отрезки подряд: «пн вт ср чт пт» → `[["mon","fri"]]`, «пн ср» →
 * `[["mon","mon"],["wed","wed"]]`. Слова подставляет экран: подписи дней на языке
 * страницы, а не наши.
 */
export function dayRuns(days: readonly string[]): [WeekdayKey, WeekdayKey][] {
  const idx = [...new Set(days)]
    .map((d) => WEEKDAY_KEYS.indexOf(d as WeekdayKey))
    .filter((i) => i >= 0)
    .sort((a, b) => a - b);
  const runs: [WeekdayKey, WeekdayKey][] = [];
  let start = -1;
  let prev = -1;
  for (const i of idx) {
    if (start < 0) {
      start = prev = i;
    } else if (i === prev + 1) {
      prev = i;
    } else {
      runs.push([WEEKDAY_KEYS[start], WEEKDAY_KEYS[prev]]);
      start = prev = i;
    }
  }
  if (start >= 0) runs.push([WEEKDAY_KEYS[start], WEEKDAY_KEYS[prev]]);
  return runs;
}

/**
 * Сколько занятий даст набор блоков на `weeks` недель (без учёта уже прошедших дней).
 * У услуги и аренды (слайс JF) блок — окно приёма, и оно режется на сеансы
 * `sessionMin`: сеансов в окне столько, сколько целиком влезает.
 */
export function plannedCount(blocks: readonly TimeBlock[], weeks: number, sessionMin: number | null = null): number {
  return blocks.reduce((n, b) => n + b.days.length * (sessionMin ? sessionStarts(b, sessionMin).length : 1), 0) * weeks;
}

/** Длительность сеанса услуги и аренды, минут: от 15 минут до суток. */
export const MIN_SESSION = 15;
export const MAX_SESSION = 1440;

export function validSession(raw: unknown): number | null {
  const n = typeof raw === "string" ? Number(raw.trim()) : typeof raw === "number" ? raw : NaN;
  return Number.isInteger(n) && n >= MIN_SESSION && n <= MAX_SESSION ? n : null;
}

/**
 * Начала сеансов внутри окна «с — до», минутами от полуночи. Хвост короче сеанса сеансом
 * не становится: обещать час там, где осталось сорок минут, значило бы обещать
 * невозможное (правило BI). Сеанс длиннее окна — сеансов ноль, и экран это скажет.
 */
export function sessionStarts(b: Pick<TimeBlock, "from" | "to">, sessionMin: number): number[] {
  const a = clockMinutes(b.from);
  const z = clockMinutes(b.to);
  if (a === null || z === null || z <= a || !(sessionMin > 0)) return [];
  const out: number[] = [];
  for (let m = a; m + sessionMin <= z; m += sessionMin) out.push(m);
  return out;
}

/**
 * Нарезать запланированные окна на сеансы. Чистая — её зовёт сервер, а не браузер: у
 * нарезки один автор, и одна серия ложится одной строкой журнала.
 */
export function splitIntoSessions<T extends { startsAt: Date; endsAt: Date }>(
  windows: readonly T[],
  sessionMin: number,
): { startsAt: Date; endsAt: Date }[] {
  const step = sessionMin * 60_000;
  const out: { startsAt: Date; endsAt: Date }[] = [];
  for (const w of windows) {
    for (let s = w.startsAt.getTime(); s + step <= w.endsAt.getTime(); s += step) {
      out.push({ startsAt: new Date(s), endsAt: new Date(s + step) });
    }
  }
  return out;
}

/** Пересекается ли хоть один новый сеанс с уже стоящим: у ресурса одно место. */
export function overlapsAny(
  planned: ReadonlyArray<{ startsAt: Date; endsAt: Date }>,
  existing: ReadonlyArray<{ startsAt: Date; endsAt: Date }>,
): boolean {
  return planned.some((p) => existing.some((e) => p.startsAt < e.endsAt && e.startsAt < p.endsAt));
}

/** Готовые раскладки экрана: одно время на все дни и «будни и выходные по-разному». */
export function blockTemplate(kind: "one" | "split"): TimeBlock[] {
  if (kind === "one") return [{ days: ["mon", "wed", "fri"], from: "18:30", to: "19:30", seats: "12" }];
  return [
    { days: ["mon", "tue", "wed", "thu", "fri"], from: "18:30", to: "19:30", seats: "12" },
    { days: ["sat", "sun"], from: "10:00", to: "11:30", seats: "12" },
  ];
}

/** Раскладки окна приёма услуги и аренды (JF): одно окно на будни или будни и суббота. */
export function sessionTemplate(kind: "one" | "split"): TimeBlock[] {
  if (kind === "one") return [{ days: ["mon", "tue", "wed", "thu", "fri"], from: "10:00", to: "18:00", seats: "1" }];
  return [
    { days: ["mon", "tue", "wed", "thu", "fri"], from: "10:00", to: "19:00", seats: "1" },
    { days: ["sat"], from: "10:00", to: "15:00", seats: "1" },
  ];
}

/**
 * Неделя одной строкой по живым занятиям — для витрины: «Пн–Пт 18:30–19:30» и
 * «Сб–Вс 10:00–11:30». Считается **в поясе занятия** (BN): у сервера и у браузера пояса
 * свои, и «19:00» без пояса — неизвестно чей вечер.
 */
export type WeekRow = { runs: [WeekdayKey, WeekdayKey][]; from: string; to: string };

export function weekSummary(
  rawSlots: ReadonlyArray<{ startsAt: Date; endsAt: Date; timezone: string }>,
  opts: { mergeTouching?: boolean } = {},
): WeekRow[] {
  // Сеансы услуги идут встык (10:00–11:00, 11:00–12:00…), и строкой недели читаются как
  // окно приёма «10:00–18:00». У занятий не склеиваем: два класса подряд — два класса.
  const slots = opts.mergeTouching ? mergeTouching(rawSlots) : rawSlots;
  const byTime = new Map<string, Set<WeekdayKey>>();
  const order: string[] = [];
  for (const s of slots) {
    const from = localClock(s.startsAt, s.timezone);
    const to = localClock(s.endsAt, s.timezone);
    const day = localWeekday(s.startsAt, s.timezone);
    if (!from || !to || !day) continue;
    const key = `${from}|${to}`;
    if (!byTime.has(key)) {
      byTime.set(key, new Set());
      order.push(key);
    }
    byTime.get(key)!.add(day);
  }
  return order
    .map((key) => {
      const [from, to] = key.split("|");
      return { runs: dayRuns([...byTime.get(key)!]), from, to };
    })
    .sort((a, b) => WEEKDAY_KEYS.indexOf(a.runs[0][0]) - WEEKDAY_KEYS.indexOf(b.runs[0][0]) || a.from.localeCompare(b.from));
}

function mergeTouching(
  slots: ReadonlyArray<{ startsAt: Date; endsAt: Date; timezone: string }>,
): { startsAt: Date; endsAt: Date; timezone: string }[] {
  const sorted = [...slots].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const out: { startsAt: Date; endsAt: Date; timezone: string }[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && last.timezone === s.timezone && last.endsAt.getTime() === s.startsAt.getTime()) {
      last.endsAt = s.endsAt;
    } else {
      out.push({ startsAt: s.startsAt, endsAt: s.endsAt, timezone: s.timezone });
    }
  }
  return out;
}

function parts(d: Date, timeZone: string): Intl.DateTimeFormatPart[] | null {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
      hourCycle: "h23",
    }).formatToParts(d);
  } catch {
    return null;
  }
}

function localClock(d: Date, tz: string): string | null {
  const p = parts(d, tz);
  if (!p) return null;
  const h = p.find((x) => x.type === "hour")?.value;
  const m = p.find((x) => x.type === "minute")?.value;
  return h && m ? `${h}:${m}` : null;
}

const SHORT_TO_KEY: Record<string, WeekdayKey> = {
  Mon: "mon",
  Tue: "tue",
  Wed: "wed",
  Thu: "thu",
  Fri: "fri",
  Sat: "sat",
  Sun: "sun",
};

function localWeekday(d: Date, tz: string): WeekdayKey | null {
  const w = parts(d, tz)?.find((x) => x.type === "weekday")?.value;
  return w ? (SHORT_TO_KEY[w] ?? null) : null;
}
