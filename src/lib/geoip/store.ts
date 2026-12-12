/**
 * Файл базы стран на диске и его чтение в память. Слайс FW.
 *
 * Собственный компактный вид вместо csv: 367 тысяч диапазонов читаются одним
 * `readFile` и живут двумя типизированными массивами (≈1,8 МБ), а не миллионом строк.
 *
 * Читается **лениво и один раз на процесс**, с кэшем в `globalThis`: Next собирает
 * серверный код бандлами, и переменная модуля завелась бы в каждом из них своя — ровно
 * тот дефект, который живой прогон BL нашёл у счётчика чужих служб.
 */
import { readFile, writeFile, rename, mkdir, stat } from "node:fs/promises";
import path from "node:path";
import { lookupCountry, unpackRanges, type PackedBytes, type PackedGeo } from "@/lib/geoip/format";

const MAGIC = "TGEO";

export function geoipDir(): string {
  return process.env.GEOIP_DIR || "/home/dv/trientes-data/geoip";
}
export function geoipFile(): string {
  return path.join(geoipDir(), "country-v1.bin");
}

export function encodeGeoFile(packed: PackedBytes): Buffer {
  const header = Buffer.from(packed.header, "utf8");
  const head = Buffer.alloc(8);
  head.write(MAGIC, 0, "ascii");
  head.writeUInt32LE(header.length, 4);
  return Buffer.concat([
    head,
    header,
    Buffer.from(packed.starts.buffer, packed.starts.byteOffset, packed.starts.byteLength),
    Buffer.from(packed.ends.buffer, packed.ends.byteOffset, packed.ends.byteLength),
    Buffer.from(packed.index.buffer, packed.index.byteOffset, packed.index.byteLength),
  ]);
}

export function decodeGeoFile(buf: Buffer): PackedGeo {
  if (buf.length < 8 || buf.toString("ascii", 0, 4) !== MAGIC) throw new Error("geoip: bad file");
  const headerLen = buf.readUInt32LE(4);
  const header = buf.toString("utf8", 8, 8 + headerLen);
  const head = JSON.parse(header) as { v: number; count: number; codes: string[] };
  const base = 8 + headerLen;
  const starts = new Uint32Array(head.count);
  const ends = new Uint32Array(head.count);
  const index = new Uint8Array(head.count);
  for (let i = 0; i < head.count; i++) {
    starts[i] = buf.readUInt32LE(base + i * 4);
    ends[i] = buf.readUInt32LE(base + head.count * 4 + i * 4);
  }
  index.set(buf.subarray(base + head.count * 8, base + head.count * 9));
  return unpackRanges({ header, starts, ends, index });
}

export async function writeGeoFile(packed: PackedBytes): Promise<string> {
  await mkdir(geoipDir(), { recursive: true });
  const target = geoipFile();
  const tmp = `${target}.tmp`;
  // Пишем во временный файл и переименовываем: читатель не должен поймать половину базы.
  await writeFile(tmp, encodeGeoFile(packed));
  await rename(tmp, target);
  return target;
}

type Cache = { geo: PackedGeo | null; at: number; mtime: number };
const g = globalThis as unknown as { __trGeoip?: Cache };

/** Перечитываем, только когда файл сменился: прогон кладёт новую базу раз в месяц. */
export async function loadGeoip(): Promise<PackedGeo | null> {
  const file = geoipFile();
  let mtime = 0;
  try {
    mtime = (await stat(file)).mtimeMs;
  } catch {
    g.__trGeoip = { geo: null, at: Date.now(), mtime: 0 };
    return null;
  }
  const cached = g.__trGeoip;
  if (cached && cached.mtime === mtime) return cached.geo;
  try {
    const geo = decodeGeoFile(await readFile(file));
    g.__trGeoip = { geo, at: Date.now(), mtime };
    return geo;
  } catch {
    // Испорченный файл — это «не знаем», а не падение страницы: каталог покажет весь мир.
    g.__trGeoip = { geo: null, at: Date.now(), mtime };
    return null;
  }
}

/** Страна посетителя по его адресу. Нет базы, нет адреса, IPv6 — `null`. */
export async function countryByIp(ip: string | null | undefined): Promise<string | null> {
  if (!ip || ip === "unknown") return null;
  const geo = await loadGeoip();
  return lookupCountry(geo, ip);
}

export async function geoipStats(): Promise<{ ok: boolean; count: number; updatedAt: Date | null }> {
  try {
    const st = await stat(geoipFile());
    const geo = await loadGeoip();
    return { ok: Boolean(geo), count: geo?.count ?? 0, updatedAt: st.mtime };
  } catch {
    return { ok: false, count: 0, updatedAt: null };
  }
}
