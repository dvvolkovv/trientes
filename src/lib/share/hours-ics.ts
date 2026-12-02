/**
 * Часы работы — повторяющимися событиями календаря (ТЗ от 29.11.2026, § 6).
 *
 * Просьба владельца дословно: из календаря одним нажатием видеть, работает ли
 * сейчас предприятие, и открыть его карточку. Поэтому в событии стоят название,
 * адрес и ссылка на карточку, а повтор — недельный по своему дню.
 *
 * **Без часового пояса календаря не делаем вовсе.** Время без пояса — неизвестно
 * чей час (то же решение, которым BN отказался показывать «открыто сейчас» у
 * точки без пояса): событие уехало бы на часы, и человек пришёл бы к закрытой
 * двери. Кнопки в таком случае нет.
 *
 * `VTIMEZONE` в файл не кладём, а ставим `TZID` с именем зоны IANA: правила
 * переходов на летнее время знает платформа календаря, а не мы, и переписывать
 * их своей таблицей — та же болезнь, что своя таблица зон (BN).
 */
import { WEEK_DAYS, type WeekDay, type WeekHours } from "@/lib/opening-hours";
import { escapeIcsValue, icsFile } from "@/lib/share/ics-text";

/** День недели именем формата. */
const BYDAY: Record<WeekDay, string> = {
  mon: "MO", tue: "TU", wed: "WE", thu: "TH", fri: "FR", sat: "SA", sun: "SU",
};

export type HoursIcsInput = {
  name: string;
  week: WeekHours | null | undefined;
  timezone: string | null | undefined;
  address: string | null;
  /** Ссылка на карточку: из календаря человек идёт сюда. */
  url: string;
  /** Для имён и штампа: подставляется в тестах. */
  now: Date;
  /** Своя часть `UID`, чтобы два предприятия не слиплись в одном календаре. */
  uid: string;
  /** Подпись события: «{name} работает» на языке читателя. */
  summary: (name: string) => string;
};

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Местная дата в поясе магазина: год, месяц, день и день недели. */
function localDate(timezone: string, now: Date): { y: number; m: number; d: number; day: WeekDay } | null {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric", month: "2-digit", day: "2-digit", weekday: "short",
    }).formatToParts(now);
    const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const y = Number(pick("year"));
    const m = Number(pick("month"));
    const d = Number(pick("day"));
    const day = WEEK_DAYS.find((w) => w === pick("weekday").toLowerCase().slice(0, 3));
    if (!day || Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(d)) return null;
    return { y, m, d, day };
  } catch {
    return null;
  }
}

/** Сдвиг даты на N суток по календарю, без часовых поясов: нам нужна только дата. */
function shiftDate(y: number, m: number, d: number, days: number): { y: number; m: number; d: number } {
  const at = new Date(Date.UTC(y, m - 1, d));
  at.setUTCDate(at.getUTCDate() + days);
  return { y: at.getUTCFullYear(), m: at.getUTCMonth() + 1, d: at.getUTCDate() };
}

const stampUtc = (at: Date): string =>
  `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}T${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}Z`;

/**
 * Календарь часов работы. `null` — часов нет, пояса нет или всю неделю закрыто:
 * «закрыто навсегда» событиями не описывается, а пустой файл человек прочтёт как
 * сбой (правило BN о семи закрытых днях).
 */
export function hoursIcs(input: HoursIcsInput): string | null {
  const { week, timezone, now } = input;
  if (!week || !timezone) return null;
  const today = localDate(timezone, now);
  if (!today) return null;

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Trientes//Company hours//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsValue(input.name)}`,
    `X-WR-TIMEZONE:${timezone}`,
  ];

  const todayIndex = WEEK_DAYS.indexOf(today.day);
  let events = 0;

  WEEK_DAYS.forEach((day, index) => {
    const value = week[day];
    if (!value || value.kind === "closed") return;
    // Ближайшее вхождение этого дня недели, считая от сегодняшнего по месту.
    const ahead = (index - todayIndex + 7) % 7;
    const date = shiftDate(today.y, today.m, today.d, ahead);
    const stamp = (dd: { y: number; m: number; d: number }, hhmm: string) =>
      `${dd.y}${pad(dd.m)}${pad(dd.d)}T${hhmm.replace(":", "")}00`;

    const spans: [string, string, boolean][] =
      value.kind === "allday"
        ? [["00:00", "00:00", true]]
        : value.spans.map(([from, to]) => [from, to, to <= from]);

    spans.forEach(([from, to, nextDay], n) => {
      // Промежуток через полночь кончается в следующие сутки — так же, как его
      // считает `openStateAt`: бар до двух ночи работает в два ночи.
      const endDate = nextDay ? shiftDate(date.y, date.m, date.d, 1) : date;
      lines.push(
        "BEGIN:VEVENT",
        `UID:${input.uid}-${day}${n ? `-${n}` : ""}@trientes.org`,
        `DTSTAMP:${stampUtc(now)}`,
        `DTSTART;TZID=${timezone}:${stamp(date, from)}`,
        `DTEND;TZID=${timezone}:${stamp(endDate, to)}`,
        `RRULE:FREQ=WEEKLY;BYDAY=${BYDAY[day]}`,
        `SUMMARY:${escapeIcsValue(input.summary(input.name))}`,
        ...(input.address ? [`LOCATION:${escapeIcsValue(input.address)}`] : []),
        `DESCRIPTION:${escapeIcsValue(input.url)}`,
        `URL:${escapeIcsValue(input.url)}`,
        "TRANSP:TRANSPARENT",
        "END:VEVENT",
      );
      events += 1;
    });
  });

  if (events === 0) return null;
  lines.push("END:VCALENDAR");
  return icsFile(lines);
}
