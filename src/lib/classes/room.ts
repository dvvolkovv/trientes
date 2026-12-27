/**
 * Зал или кабинет внутри точки (слайс JK).
 *
 * Точка — адрес студии целиком (DI), а в одном доме бывает несколько комнат. Поэтому
 * общий ресурс «комната» назван словом продавца внутри своей точки: два занятия **разных**
 * предложений в одной названной комнате в одно время — двойная бронь, и сервер её
 * отвергает. Без названия комнаты правило не применяется — проверять нечего (тот же
 * приём, что у ведущего без имени в JG). Своей таблицы комнат не заводим: продавцу
 * хватает слова, а справочник, которым никто не управляет, разошёлся бы с ним.
 */

export const ROOM_MAX = 40;

/** Слово продавца как его хранить: пробелы сжаты, пусто — `null`, длиннее предела — отказ. */
export function parseRoom(raw: string | null | undefined): { ok: true; value: string | null } | { ok: false } {
  const v = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!v) return { ok: true, value: null };
  if (v.length > ROOM_MAX) return { ok: false };
  // управляющие знаки не берём: слово печатается на билете и в расписании
  if (/[\u0000-\u001f\u007f]/.test(v)) return { ok: false };
  return { ok: true, value: v };
}

/** Ключ сравнения: «Большой зал» и «большой  ЗАЛ» — одна комната, иначе опечатка делит её надвое. */
export function roomKey(room: string): string {
  return room.replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

type Span = { startsAt: Date; endsAt: Date };

/** Есть ли среди стоящих занятий той же точки занятие в той же комнате, пересекающее новое. */
export function roomClash(planned: Span[], room: string, existing: (Span & { room: string | null })[]): boolean {
  const key = roomKey(room);
  const same = existing.filter((e) => e.room != null && roomKey(e.room) === key);
  return planned.some((p) => same.some((e) => p.startsAt < e.endsAt && e.startsAt < p.endsAt));
}

/** Место для показа: «Студия · Большой зал»; без комнаты — имя точки как прежде. */
export function placeWithRoom(point: string | null | undefined, room: string | null | undefined): string | null {
  if (!point) return null;
  return room ? `${point} · ${room}` : point;
}
