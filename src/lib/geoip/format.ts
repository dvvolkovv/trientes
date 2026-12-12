/**
 * Страна по адресу посетителя: разбор открытой базы и поиск по ней. Слайс FW.
 * Спека `docs/superpowers/specs/2026-12-12-catalog-steps-country-design.md`.
 *
 * Всё чистое: ни одного запроса, ни одного чтения диска — только числа. База
 * (db-ip country lite, CC BY 4.0) приходит строками `начало,конец,код`; её качает прогон
 * воркера раз в месяц, а здесь она превращается в два массива и ищется двоичным поиском.
 *
 * Решения, которые стоит помнить:
 *
 * - **IPv6 не разбираем вовсе.** За весь живой лог nginx (15 610 строк) IPv6-адресов ноль,
 *   а разбор «по первым 64 битам» отвечал бы неизвестно чем. Неизвестный адрес честно даёт
 *   «не знаем», и страница тогда показывает весь мир (правило BD: «не названо» и «ноль» —
 *   разные вещи).
 * - **`ZZ` базы страной не считается.** Так сама база помечает «неизвестно»; выдать её за
 *   страну значило бы отобрать каталог по несуществующему коду.
 * - **Вне диапазона — «не знаем», а не ближайшая страна.** Двоичный поиск находит нижнюю
 *   границу, и проверка конца диапазона обязательна: без неё адрес из дыры между
 *   диапазонами получил бы страну соседа.
 */

/** Адрес IPv4 числом. Всё остальное (IPv6, мусор, частичная запись) — `null`. */
export function ipv4ToNumber(raw: string): number | null {
  const text = (raw ?? "").trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) return null;
  const parts = text.split(".").map((p) => Number(p));
  let n = 0;
  for (const p of parts) {
    if (!Number.isInteger(p) || p < 0 || p > 255) return null;
    n = n * 256 + p;
  }
  return n;
}

export type GeoRange = { start: number; end: number; country: string };

const CODE = /^[A-Z]{2}$/;

/** Строка базы. Негодная строка пропускается, а не валит разбор файла целиком. */
export function parseDbipLine(line: string): GeoRange | null {
  const parts = (line ?? "").trim().split(",");
  if (parts.length !== 3) return null;
  const start = ipv4ToNumber(parts[0]);
  const end = ipv4ToNumber(parts[1]);
  const country = parts[2].trim().toUpperCase();
  if (start === null || end === null || end < start) return null;
  if (!CODE.test(country)) return null;
  return { start, end, country };
}

export type PackedGeo = {
  /** Начала диапазонов по возрастанию — по ним идёт двоичный поиск. */
  starts: Uint32Array;
  /** Концы: без них адрес из дыры между диапазонами получил бы страну соседа. */
  ends: Uint32Array;
  /** Номер страны в `codes` у каждого диапазона. */
  index: Uint8Array;
  codes: string[];
  count: number;
};

export type PackedBytes = { header: string; starts: Uint32Array; ends: Uint32Array; index: Uint8Array };

/**
 * Упаковка в компактный вид: два числа и байт на диапазон вместо строки. На живой базе
 * это 367 тысяч диапазонов ≈ 1,8 МБ в памяти вместо десятков мегабайт текста.
 */
export function packRanges(ranges: readonly GeoRange[]): PackedBytes {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const codes: string[] = [];
  const codeIndex = new Map<string, number>();
  const starts = new Uint32Array(sorted.length);
  const ends = new Uint32Array(sorted.length);
  const index = new Uint8Array(sorted.length);
  sorted.forEach((r, i) => {
    let ci = codeIndex.get(r.country);
    if (ci === undefined) {
      // Больше 255 стран в базе не бывает (в живой — 247), но проверка обязательна:
      // молча положить 256-ю страну означало бы отдавать чужую страну всем её адресам.
      if (codes.length > 255) throw new Error("geoip: too many country codes");
      ci = codes.length;
      codes.push(r.country);
      codeIndex.set(r.country, ci);
    }
    starts[i] = r.start;
    ends[i] = r.end;
    index[i] = ci;
  });
  return { header: JSON.stringify({ v: 1, count: sorted.length, codes }), starts, ends, index };
}

export function unpackRanges(packed: PackedBytes): PackedGeo {
  const head = JSON.parse(packed.header) as { v: number; count: number; codes: string[] };
  return { starts: packed.starts, ends: packed.ends, index: packed.index, codes: head.codes, count: head.count };
}

/** Страна по адресу. `null` — не знаем: адрес не IPv4, его нет в базе, или база зовёт его `ZZ`. */
export function lookupCountry(geo: PackedGeo | null, ip: string): string | null {
  if (!geo || geo.count === 0) return null;
  const n = ipv4ToNumber(ip);
  if (n === null) return null;
  let lo = 0;
  let hi = geo.count - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (geo.starts[mid] <= n) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (found < 0) return null;
  if (geo.ends[found] < n) return null;
  const code = geo.codes[geo.index[found]];
  return code && code !== "ZZ" ? code : null;
}
