/**
 * Разбор метаданных рантайма Substrate (V14) и динамический разбор SCALE по ним.
 *
 * Зачем он понадобился. До сих пор проект читал из сетей только **известные
 * заранее** значения: выпуск, баланс счёта, время блока — у каждого своя форма,
 * выписанная руками (`substrate-codec.ts`, слайсы S и T), и декодера
 * метаданных в проекте не было вовсе. Для оборота монеты по цепи этого мало:
 * движение денег описывают **события** (`System.Events`), а событие в SCALE не
 * несёт своей длины — чужое, незнакомое событие невозможно пропустить, не зная
 * его формы. Форму знает рантайм, и он отдаёт её сам: `state_getMetadata`.
 *
 * Поэтому здесь ровно две вещи: разбор реестра типов и палет из метаданных и
 * разбор значения по идентификатору типа. Ничего, кроме чтения, модуль не
 * делает — экстринсики мы по-прежнему никуда не отправляем.
 *
 * Формат V14 описан в самом Substrate (`frame-metadata`), и порядок полей здесь
 * повторяет его дословно: магия `meta`, версия, реестр типов, палеты,
 * экстринсик, тип рантайма.
 */

export type TypeDef =
  | { kind: "composite"; fields: Field[] }
  | { kind: "variant"; variants: Variant[] }
  | { kind: "sequence"; type: number }
  | { kind: "array"; len: number; type: number }
  | { kind: "tuple"; types: number[] }
  | { kind: "primitive"; name: string }
  | { kind: "compact"; type: number }
  | { kind: "bitsequence" };

export type Field = { name: string | null; type: number };
export type Variant = { name: string; index: number; fields: Field[] };

export type PortableType = { id: number; path: string[]; def: TypeDef };

export type PalletMeta = {
  name: string;
  index: number;
  eventTypeId: number | null;
  /** Имя записи хранилища → идентификатор типа значения (только Plain). */
  storage: Map<string, number>;
};

export type Metadata = {
  version: number;
  types: Map<number, PortableType>;
  pallets: PalletMeta[];
};

// Литералов BigInt (`0n`) в проекте нет: цель сборки ES2017 (`tsconfig.json`).
const ZERO = BigInt(0);
const SIX = BigInt(6);

/** Курсор по байтам: SCALE читается строго слева направо. */
class Cursor {
  constructor(
    readonly buf: Uint8Array,
    public i = 0,
  ) {}
  u8(): number {
    if (this.i >= this.buf.length) throw new Error("scale: конец данных");
    return this.buf[this.i++];
  }
  bytes(n: number): Uint8Array {
    if (this.i + n > this.buf.length) throw new Error("scale: конец данных");
    const out = this.buf.subarray(this.i, this.i + n);
    this.i += n;
    return out;
  }
  /** Compact<u32/u128> — переменная длина, младшие два бита задают режим. */
  compact(): bigint {
    const b = this.u8();
    const mode = b & 3;
    if (mode === 0) return BigInt(b >> 2);
    if (mode === 1) return (BigInt(this.u8()) << SIX) | BigInt(b >> 2);
    if (mode === 2) {
      let v = BigInt(b >> 2);
      for (let k = 0; k < 3; k += 1) v = v | (BigInt(this.u8()) << BigInt(6 + 8 * k));
      return v;
    }
    const len = (b >> 2) + 4;
    let v = ZERO;
    for (let k = 0; k < len; k += 1) v = v | (BigInt(this.u8()) << BigInt(8 * k));
    return v;
  }
  compactN(): number {
    return Number(this.compact());
  }
  uint(bytes: number): bigint {
    let v = ZERO;
    for (let k = 0; k < bytes; k += 1) v = v | (BigInt(this.u8()) << BigInt(8 * k));
    return v;
  }
  text(): string {
    const len = this.compactN();
    return new TextDecoder().decode(this.bytes(len));
  }
  vec<T>(read: () => T): T[] {
    const len = this.compactN();
    const out: T[] = new Array(len);
    for (let k = 0; k < len; k += 1) out[k] = read();
    return out;
  }
  option<T>(read: () => T): T | null {
    return this.u8() === 1 ? read() : null;
  }
}

const PRIMITIVES = [
  "bool", "char", "str", "u8", "u16", "u32", "u64", "u128", "u256",
  "i8", "i16", "i32", "i64", "i128", "i256",
];

function readField(c: Cursor): Field {
  const name = c.option(() => c.text());
  const type = c.compactN();
  c.option(() => c.text()); // typeName
  c.vec(() => c.text()); // docs
  return { name, type };
}

function readTypeDef(c: Cursor): TypeDef {
  const tag = c.u8();
  switch (tag) {
    case 0:
      return { kind: "composite", fields: c.vec(() => readField(c)) };
    case 1:
      return {
        kind: "variant",
        variants: c.vec(() => {
          const name = c.text();
          const fields = c.vec(() => readField(c));
          const index = c.u8();
          c.vec(() => c.text()); // docs
          return { name, index, fields };
        }),
      };
    case 2:
      return { kind: "sequence", type: c.compactN() };
    case 3: {
      const len = Number(c.uint(4));
      return { kind: "array", len, type: c.compactN() };
    }
    case 4:
      return { kind: "tuple", types: c.vec(() => c.compactN()) };
    case 5:
      return { kind: "primitive", name: PRIMITIVES[c.u8()] ?? "unknown" };
    case 6:
      return { kind: "compact", type: c.compactN() };
    case 7: {
      c.compactN(); // bit store
      c.compactN(); // bit order
      return { kind: "bitsequence" };
    }
    default:
      throw new Error(`metadata: незнакомый вид типа ${tag}`);
  }
}

/**
 * Разбор ответа `state_getMetadata`. Поддерживаем только V14: другая версия —
 * отказ вслух, а не чтение по форме, которой у неё может не быть.
 */
export function parseMetadata(hex: string): Metadata {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const buf = new Uint8Array(clean.length / 2);
  for (let k = 0; k < buf.length; k += 1) buf[k] = parseInt(clean.substr(k * 2, 2), 16);
  const c = new Cursor(buf);
  const magic = c.bytes(4);
  if (new TextDecoder().decode(magic) !== "meta") throw new Error("metadata: не метаданные");
  const version = c.u8();
  if (version !== 14) throw new Error(`metadata: поддержана только V14, пришла V${version}`);

  const types = new Map<number, PortableType>();
  const count = c.compactN();
  for (let k = 0; k < count; k += 1) {
    const id = c.compactN();
    const path = c.vec(() => c.text());
    c.vec(() => {
      c.text();
      c.option(() => c.compactN());
    }); // params
    const def = readTypeDef(c);
    c.vec(() => c.text()); // docs
    types.set(id, { id, path, def });
  }

  const pallets = c.vec<PalletMeta>(() => {
    const name = c.text();
    const storage = new Map<string, number>();
    c.option(() => {
      c.text(); // prefix
      c.vec(() => {
        const itemName = c.text();
        c.u8(); // modifier
        const entryTag = c.u8();
        let valueType: number;
        if (entryTag === 0) {
          valueType = c.compactN();
        } else {
          c.vec(() => c.u8()); // hashers
          c.compactN(); // key
          valueType = c.compactN();
        }
        c.vec(() => c.u8()); // fallback
        c.vec(() => c.text()); // docs
        storage.set(itemName, valueType);
      });
    });
    c.option(() => c.compactN()); // calls
    const eventTypeId = c.option(() => c.compactN());
    c.vec(() => {
      c.text();
      c.compactN();
      c.vec(() => c.u8());
      c.vec(() => c.text());
    }); // constants
    c.option(() => c.compactN()); // error
    const index = c.u8();
    return { name, index, eventTypeId, storage };
  });

  return { version, types, pallets };
}

export type Decoded =
  | bigint
  | boolean
  | string
  | Uint8Array
  | Decoded[]
  | { __variant: string; __index: number; fields: Record<string, Decoded> }
  | { [key: string]: Decoded };

/**
 * Разбор значения по идентификатору типа. Незнакомого тут быть не может: форму
 * назвал сам рантайм, и если она не сошлась — это наша ошибка чтения, а не
 * «пустые данные», поэтому бросаем, а не возвращаем `null`.
 */
export function decodeValue(meta: Metadata, typeId: number, c: Cursor): Decoded {
  const type = meta.types.get(typeId);
  if (!type) throw new Error(`scale: нет типа ${typeId}`);
  const def = type.def;
  switch (def.kind) {
    case "primitive": {
      const n = def.name;
      if (n === "bool") return c.u8() === 1;
      if (n === "str") return c.text();
      if (n === "char") return String.fromCharCode(c.u8());
      const bits = Number(n.slice(1));
      if (!Number.isFinite(bits)) throw new Error(`scale: примитив ${n}`);
      return c.uint(bits / 8);
    }
    case "compact":
      return c.compact();
    case "sequence": {
      const inner = meta.types.get(def.type);
      // Vec<u8> — байты, а не массив чисел: так короче и так его и читают.
      if (inner?.def.kind === "primitive" && inner.def.name === "u8") {
        return c.bytes(c.compactN()).slice();
      }
      return c.vec(() => decodeValue(meta, def.type, c));
    }
    case "array": {
      const inner = meta.types.get(def.type);
      if (inner?.def.kind === "primitive" && inner.def.name === "u8") {
        return c.bytes(def.len).slice();
      }
      const out: Decoded[] = [];
      for (let k = 0; k < def.len; k += 1) out.push(decodeValue(meta, def.type, c));
      return out;
    }
    case "tuple": {
      if (def.types.length === 0) return [];
      return def.types.map((t) => decodeValue(meta, t, c));
    }
    case "composite": {
      if (def.fields.length === 1 && def.fields[0].name === null) {
        // Новый тип поверх одного значения (`AccountId32(…)`) — разворачиваем.
        return decodeValue(meta, def.fields[0].type, c);
      }
      const out: Record<string, Decoded> = {};
      def.fields.forEach((f, idx) => {
        out[f.name ?? String(idx)] = decodeValue(meta, f.type, c);
      });
      return out;
    }
    case "variant": {
      const index = c.u8();
      const v = def.variants.find((x) => x.index === index);
      if (!v) throw new Error(`scale: нет варианта ${index} у типа ${typeId}`);
      const fields: Record<string, Decoded> = {};
      v.fields.forEach((f, idx) => {
        fields[f.name ?? String(idx)] = decodeValue(meta, f.type, c);
      });
      return { __variant: v.name, __index: index, fields };
    }
    case "bitsequence": {
      const bits = c.compactN();
      return c.bytes(Math.ceil(bits / 8)).slice();
    }
  }
}

/** Разбор значения с начала буфера; хвост считается нашей ошибкой чтения. */
export function decodeFromHex(meta: Metadata, typeId: number, hex: string): Decoded {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const buf = new Uint8Array(clean.length / 2);
  for (let k = 0; k < buf.length; k += 1) buf[k] = parseInt(clean.substr(k * 2, 2), 16);
  const c = new Cursor(buf);
  const value = decodeValue(meta, typeId, c);
  if (c.i !== buf.length) throw new Error(`scale: ${buf.length - c.i} лишних байт`);
  return value;
}

export { Cursor };
