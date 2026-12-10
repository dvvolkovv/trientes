/**
 * Мои занятия — файлом календаря (слайс FI, пункт 2 порядка разбора 10.12.2026).
 *
 * До слайса кабинет показывал список записей, и перенести занятие в календарь телефона
 * было нечем: человек набирал дату руками. Событие несёт то, что нужно на входе в зал, —
 * время в поясе занятия, место и «что взять с собой».
 *
 * Решения, которые стоит помнить:
 *
 * - **ссылки на трансляцию в файле нет** (правило DZ: её нет даже на билете, а файл
 *   календаря уезжает в чужую службу и бывает расшарен); **ссылки на билет тоже нет** —
 *   билет предъявитель (DI/CK). В описании стоит адрес кабинета, то есть за входом;
 * - **пояс — пояс занятия** (`TZID`), `VTIMEZONE` не пишем: правила переходов на летнее
 *   время знает платформа календаря, а не мы (дословно решение CU о часах предприятия);
 * - **отменённое занятие в файл не кладём**: `METHOD:CANCEL` — протокол приглашений, а мы
 *   отдаём подписку на свои события;
 * - **будильника (`VALARM`) нет:** напоминание у нас своё (DZ), и второй звонок о том же —
 *   спам, только чужими руками (правила BG, BP).
 */
import { escapeIcsValue, icsFile } from "@/lib/share/ics-text";

export type BookingIcsRow = {
  bookingId: string;
  /** Название занятия — то же, что человек видит в кабинете. */
  name: string;
  startsAt: Date;
  endsAt: Date;
  /** Пояс занятия: без него «19:00» — неизвестно чей вечер (разбор BN). */
  timezone: string;
  /** Место: зал с городом или `null` у онлайн-занятия. */
  place: string | null;
  online: boolean;
  /** «Что взять с собой» — из характеристик паспорта (слайс FI). */
  bringWith: string | null;
  /** Чья это запись — для `UID`, чтобы два человека не слиплись в одном календаре. */
  userId: string;
};

export type BookingIcsWords = {
  /** Название календаря в чужой службе. */
  calendarName: string;
  /** Подпись онлайн-занятия вместо адреса. */
  online: string;
  /** «Что взять с собой: …» — та же подпись, что на экране. */
  bringWith: (value: string) => string;
};

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

const stampUtc = (at: Date): string =>
  `${at.getUTCFullYear()}${pad(at.getUTCMonth() + 1)}${pad(at.getUTCDate())}T${pad(at.getUTCHours())}${pad(at.getUTCMinutes())}${pad(at.getUTCSeconds())}Z`;

/**
 * Местное время занятия в его поясе: формат требует «настенных» часов рядом с `TZID`, а
 * не UTC. Считается платформой (`Intl`), а не своей таблицей сдвигов (разбор BN).
 */
function localStamp(at: Date, timezone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(at);
    const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const y = pick("year");
    const m = pick("month");
    const d = pick("day");
    // В формате en-GB полночь приходит как «24», а календарю нужен ноль того же дня.
    const hh = pick("hour") === "24" ? "00" : pick("hour");
    const mm = pick("minute");
    const ss = pick("second");
    if (!y || !m || !d || !hh || !mm || !ss) return null;
    return `${y}${m}${d}T${hh}${mm}${ss}`;
  } catch {
    return null;
  }
}

/**
 * Календарь записей. `null` — ни одного события: пустой файл человек прочтёт как сбой
 * службы (дословно правило `hoursIcs` о семи закрытых днях).
 */
export function bookingsIcs(
  rows: readonly BookingIcsRow[],
  words: BookingIcsWords,
  now: Date,
  /**
   * Куда ведёт событие: адрес кабинета **с языком человека**. Без локали редирект уводит
   * на английскую страницу (поймано живым прогоном), а язык файла мы уже выбрали по его
   * кабинету — ссылка обязана быть на том же языке.
   */
  cabinetUrl: string,
): string | null {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Trientes//My classes//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsValue(words.calendarName)}`,
  ];

  let events = 0;
  for (const row of rows) {
    const start = localStamp(row.startsAt, row.timezone);
    const end = localStamp(row.endsAt, row.timezone);
    // Негодный пояс события не даёт: время без пояса уехало бы на часы, и человек
    // пришёл бы не к тому часу (правило BN).
    if (!start || !end) continue;
    const place = row.online ? words.online : row.place;
    const description = [row.bringWith ? words.bringWith(row.bringWith) : null, cabinetUrl]
      .filter(Boolean)
      .join("\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:booking-${row.bookingId}-${row.userId}@trientes.org`,
      `DTSTAMP:${stampUtc(now)}`,
      `DTSTART;TZID=${row.timezone}:${start}`,
      `DTEND;TZID=${row.timezone}:${end}`,
      `SUMMARY:${escapeIcsValue(row.name)}`,
      ...(place ? [`LOCATION:${escapeIcsValue(place)}`] : []),
      `DESCRIPTION:${escapeIcsValue(description)}`,
      `URL:${escapeIcsValue(cabinetUrl)}`,
      "END:VEVENT",
    );
    events += 1;
  }

  if (events === 0) return null;
  lines.push("END:VCALENDAR");
  return icsFile(lines);
}

/** Имя файла: одно занятие или все записи. */
export function bookingIcsFilename(bookingId: string | null): string {
  return bookingId ? `trientes-class-${bookingId}.ics` : "trientes-my-classes.ics";
}
