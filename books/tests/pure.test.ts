import { describe, expect, it } from "vitest";
import { adminKeyOk, bearer, hashKey, newKey } from "../src/keys.js";
import { modulesFor, PROFILE_KEYS } from "../src/profiles.js";
import { createTenantBody, settingsBody } from "../src/validate.js";

describe("ключи", () => {
  it("ключ читается из Bearer, в базу идёт только хэш", () => {
    const k = newKey("t");
    expect(bearer(`Bearer ${k.key}`)).toBe(k.key);
    expect(k.hash).toBe(hashKey(k.key));
    expect(k.hash).not.toContain(k.key.slice(6));
    expect(k.prefix).toBe(k.key.slice(0, 12));
  });
  it("негодная форма ключа отвергается до базы", () => {
    expect(bearer("Bearer abc")).toBeNull();
    expect(bearer("tb_t_x")).toBeNull();
    expect(bearer(undefined)).toBeNull();
  });
  it("ключ администратора: короткий в окружении не годится", () => {
    expect(adminKeyOk("short", "short")).toBe(false);
    const k = "x".repeat(40);
    expect(adminKeyOk(k, k)).toBe(true);
    expect(adminKeyOk(k + "y", k)).toBe(false);
    expect(adminKeyOk(null, k)).toBe(false);
  });
});

describe("профили", () => {
  it("ядро есть всегда, профиль добавляет модули", () => {
    expect(modulesFor([])).toEqual(expect.arrayContaining(["ledger", "bank", "crypto", "tax"]));
    expect(modulesFor(["finance"])).toEqual(expect.arrayContaining(["clientFunds", "custody"]));
    expect(modulesFor(["unknown"])).not.toContain("unknown");
  });
  it("реестр содержит универсальный набор", () => {
    expect(PROFILE_KEYS).toEqual(["trade", "services", "manufacturing", "food", "nonprofit", "finance"]);
  });
});

describe("проверка ввода", () => {
  it("страна и валюта приводятся к верхнему регистру", () => {
    const r = createTenantBody.parse({ externalId: "c1", name: "A", country: "at", baseCurrency: "eur" });
    expect(r.country).toBe("AT");
    expect(r.baseCurrency).toBe("EUR");
  });
  it("незнакомый профиль отвергается, повтор схлопывается", () => {
    expect(createTenantBody.safeParse({ externalId: "c1", name: "A", profiles: ["bank"] }).success).toBe(false);
    expect(createTenantBody.parse({ externalId: "c1", name: "A", profiles: ["trade", "trade"] }).profiles).toEqual(["trade"]);
  });
  it("пустая правка настроек — отказ", () => {
    expect(settingsBody.safeParse({}).success).toBe(false);
  });
});

import { assertOwnDatabase } from "../src/env.js";
describe("своя база", () => {
  it("сервис отказывается работать с чужой базой", () => {
    expect(() => assertOwnDatabase("postgresql://u:p@127.0.0.1:5432/trientes")).toThrow();
    expect(() => assertOwnDatabase(undefined)).toThrow();
    expect(assertOwnDatabase("postgresql://u:p@127.0.0.1:5432/trientes_books")).toContain("trientes_books");
  });
});
