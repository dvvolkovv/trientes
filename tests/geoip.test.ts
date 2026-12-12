import { describe, it, expect } from "vitest";
import {
  ipv4ToNumber,
  parseDbipLine,
  packRanges,
  unpackRanges,
  lookupCountry,
  type GeoRange,
} from "@/lib/geoip/format";

const RANGES: GeoRange[] = [
  { start: ipv4ToNumber("1.0.0.0")!, end: ipv4ToNumber("1.0.0.255")!, country: "AU" },
  { start: ipv4ToNumber("2.0.0.0")!, end: ipv4ToNumber("2.255.255.255")!, country: "FR" },
  { start: ipv4ToNumber("5.0.0.0")!, end: ipv4ToNumber("5.0.0.255")!, country: "ZZ" },
  { start: ipv4ToNumber("8.8.8.0")!, end: ipv4ToNumber("8.8.8.255")!, country: "US" },
];

describe("ipv4ToNumber", () => {
  it("разбирает обычный адрес", () => {
    expect(ipv4ToNumber("0.0.0.0")).toBe(0);
    expect(ipv4ToNumber("255.255.255.255")).toBe(4294967295);
    expect(ipv4ToNumber("192.168.1.1")).toBe(3232235777);
  });

  it("IPv6 и мусор адресом не считает — половинчатый разбор отвечал бы неизвестно чем", () => {
    expect(ipv4ToNumber("2a00:1450:4001:80e::200e")).toBeNull();
    expect(ipv4ToNumber("::1")).toBeNull();
    expect(ipv4ToNumber("1.2.3")).toBeNull();
    expect(ipv4ToNumber("1.2.3.256")).toBeNull();
    expect(ipv4ToNumber("")).toBeNull();
    expect(ipv4ToNumber("unknown")).toBeNull();
  });
});

describe("parseDbipLine", () => {
  it("читает строку базы", () => {
    expect(parseDbipLine("1.0.0.0,1.0.0.255,AU")).toEqual({
      start: ipv4ToNumber("1.0.0.0"),
      end: ipv4ToNumber("1.0.0.255"),
      country: "AU",
    });
  });

  it("строку IPv6 пропускает, а не роняет разбор", () => {
    expect(parseDbipLine("2001:200::,2001:200:ffff:ffff:ffff:ffff:ffff:ffff,JP")).toBeNull();
  });

  it("негодную строку пропускает", () => {
    expect(parseDbipLine("")).toBeNull();
    expect(parseDbipLine("1.0.0.0,1.0.0.255")).toBeNull();
    expect(parseDbipLine("1.0.0.0,1.0.0.255,ZZZ")).toBeNull();
  });
});

describe("lookupCountry", () => {
  const packed = unpackRanges(packRanges(RANGES));

  it("находит страну в середине и по краям диапазона", () => {
    expect(lookupCountry(packed, "1.0.0.0")).toBe("AU");
    expect(lookupCountry(packed, "1.0.0.255")).toBe("AU");
    expect(lookupCountry(packed, "1.0.0.77")).toBe("AU");
    expect(lookupCountry(packed, "2.100.0.1")).toBe("FR");
    expect(lookupCountry(packed, "8.8.8.8")).toBe("US");
  });

  it("адрес вне диапазонов — «не знаем», а не ближайшая страна", () => {
    expect(lookupCountry(packed, "1.0.1.0")).toBeNull();
    expect(lookupCountry(packed, "9.9.9.9")).toBeNull();
    expect(lookupCountry(packed, "0.0.0.1")).toBeNull();
  });

  it("ZZ — это «страна неизвестна» самой базы, а не страна", () => {
    expect(lookupCountry(packed, "5.0.0.1")).toBeNull();
  });

  it("IPv6 и мусор дают «не знаем» — базы IPv6 у нас нет вовсе", () => {
    expect(lookupCountry(packed, "2a00:1450::1")).toBeNull();
    expect(lookupCountry(packed, "unknown")).toBeNull();
  });

  it("пустая база ничего не выдумывает", () => {
    expect(lookupCountry(unpackRanges(packRanges([])), "8.8.8.8")).toBeNull();
  });
});

describe("packRanges", () => {
  it("круг упаковки и распаковки сохраняет ответы", () => {
    const again = unpackRanges(packRanges(RANGES));
    expect(again.count).toBe(RANGES.length);
    expect(lookupCountry(again, "2.0.0.1")).toBe("FR");
  });

  it("порядок диапазонов не зависит от порядка входа: двоичный поиск требует сортировки", () => {
    const shuffled = [RANGES[3], RANGES[0], RANGES[2], RANGES[1]];
    const packed = unpackRanges(packRanges(shuffled));
    expect(lookupCountry(packed, "1.0.0.1")).toBe("AU");
    expect(lookupCountry(packed, "8.8.8.8")).toBe("US");
  });
});
