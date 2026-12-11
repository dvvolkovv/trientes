import { describe, expect, it } from "vitest";
import { coinAmount, sumTransfers } from "@/lib/chain-turnover";
import { decodeFromHex, type Metadata, type PortableType } from "@/lib/substrate-metadata";

/**
 * Метаданные собираем руками, повторяя форму живой сети Taler: событие — это
 * вариант рантайма (палета) с одним полем, внутри которого вариант самой
 * палеты. Так проверяется и разбор SCALE, и правило «чужое событие
 * пропускаем по его форме, а не по догадке».
 */
function fixture(): Metadata {
  const types = new Map<number, PortableType>();
  const t = (id: number, def: PortableType["def"]) => types.set(id, { id, path: [], def });
  t(1, { kind: "primitive", name: "u8" });
  t(2, { kind: "primitive", name: "u32" });
  t(3, { kind: "primitive", name: "u128" });
  t(4, { kind: "array", len: 32, type: 1 }); // AccountId32
  t(5, {
    kind: "variant",
    variants: [
      { name: "Transfer", index: 2, fields: [
        { name: "from", type: 4 }, { name: "to", type: 4 }, { name: "amount", type: 3 },
      ] },
      { name: "Deposit", index: 7, fields: [{ name: "who", type: 4 }, { name: "amount", type: 3 }] },
    ],
  }); // события Balances
  t(6, {
    kind: "variant",
    variants: [{ name: "ExtrinsicSuccess", index: 0, fields: [{ name: "info", type: 2 }] }],
  }); // события System
  t(7, {
    kind: "variant",
    variants: [
      { name: "System", index: 0, fields: [{ name: null, type: 6 }] },
      { name: "Balances", index: 6, fields: [{ name: null, type: 5 }] },
    ],
  }); // событие рантайма
  t(8, { kind: "variant", variants: [
    { name: "ApplyExtrinsic", index: 0, fields: [{ name: null, type: 2 }] },
    { name: "Finalization", index: 1, fields: [] },
  ] }); // фаза
  t(9, { kind: "sequence", type: 4 }); // topics
  t(10, { kind: "composite", fields: [
    { name: "phase", type: 8 }, { name: "event", type: 7 }, { name: "topics", type: 9 },
  ] });
  t(11, { kind: "sequence", type: 10 });
  return {
    version: 14,
    types,
    pallets: [
      { name: "System", index: 0, eventTypeId: 6, storage: new Map([["Events", 11]]) },
      { name: "Balances", index: 6, eventTypeId: 5, storage: new Map() },
    ],
  };
}

const acc = "11".repeat(32);
/** Compact числа в SCALE: у нас встречаются все четыре режима. */
const compactHex = (n: number) => {
  if (n < 64) return (n << 2).toString(16).padStart(2, "0");
  if (n < 2 ** 14) {
    const v = (n << 2) | 1;
    return (v & 0xff).toString(16).padStart(2, "0") + ((v >> 8) & 0xff).toString(16).padStart(2, "0");
  }
  throw new Error("в тесте таких чисел нет");
};
const u128 = (v: bigint) => v.toString(16).padStart(32, "0").match(/../g)!.reverse().join("");

describe("разбор событий сети по метаданным рантайма", () => {
  const meta = fixture();

  it("считает переводы и пропускает чужие события по их форме", () => {
    // Запись события: фаза, событие рантайма, темы. Чужое событие несёт свои
    // поля, и пропустить его можно только зная форму — её и дают метаданные.
    const phase = (n: number) => "00" + n.toString(16).padStart(8, "0").match(/../g)!.reverse().join("");
    const success = phase(0) + "00" + "00" + "2a000000" + "00";
    const transfer = phase(1) + "06" + "02" + acc + acc + u128(BigInt("1500000000000")) + "00";
    const deposit = phase(2) + "06" + "07" + acc + u128(BigInt("900000000000")) + "00";
    const hex = "0x" + compactHex(3) + success + transfer + deposit;
    const { total, count } = sumTransfers(meta, hex);
    expect(count).toBe(1);
    expect(total).toBe(BigInt("1500000000000"));
  });

  it("битая запись — ошибка чтения, а не «движения не было»", () => {
    expect(() => sumTransfers(meta, "0x08" + "ff")).toThrow();
  });

  it("массив байтов читается целиком, а не по одному числу", () => {
    const value = decodeFromHex(meta, 4, "0x" + acc);
    expect(value).toBeInstanceOf(Uint8Array);
    expect((value as Uint8Array).length).toBe(32);
  });
});

describe("запись суммы в монете", () => {
  it("десятичная запись, а не двоичная дробь", () => {
    expect(coinAmount(BigInt("1500000000000"), 12)).toBe("1.5");
    expect(coinAmount(BigInt("96118460671"), 12)).toBe("0.096118460671");
    expect(coinAmount(BigInt("0"), 12)).toBe("0");
    expect(coinAmount(BigInt("1000000000000"), 12)).toBe("1");
    // Сумма, которой не хватает знаков на целую часть, не теряет нулей.
    expect(coinAmount(BigInt("1"), 12)).toBe("0.000000000001");
  });
});
