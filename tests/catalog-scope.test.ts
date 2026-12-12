import { describe, it, expect } from "vitest";
import { parseScopeParams, resolveScope, scopeWhereCountry, SCOPE_WORLD } from "@/lib/catalog/scope";

describe("parseScopeParams", () => {
  it("читает «весь мир» и страну", () => {
    expect(parseScopeParams({ scope: "world" })).toEqual({ mode: "world", country: null, city: null });
    expect(parseScopeParams({ country: "at" })).toEqual({ mode: "country", country: "AT", city: null });
    expect(parseScopeParams({ country: "AT", city: "Вена" })).toEqual({ mode: "country", country: "AT", city: "Вена" });
  });

  it("негодный код страны отбором не считается (правило DC): ссылку правят руками", () => {
    expect(parseScopeParams({ country: "ZZZ" })).toEqual({ mode: null, country: null, city: null });
    expect(parseScopeParams({ country: "" })).toEqual({ mode: null, country: null, city: null });
  });

  it("город без страны ничего не значит: он живёт внутри страны", () => {
    expect(parseScopeParams({ city: "Вена" })).toEqual({ mode: null, country: null, city: null });
  });
});

describe("resolveScope", () => {
  it("выбор руками старше cookie, cookie старше догадки", () => {
    expect(resolveScope({ param: { mode: "country", country: "CZ", city: null }, cookie: "AT", guess: "DE" })).toEqual({
      mode: "country", country: "CZ", city: null, source: "param",
    });
    expect(resolveScope({ param: null, cookie: "AT", guess: "DE" })).toEqual({
      mode: "country", country: "AT", city: null, source: "cookie",
    });
    expect(resolveScope({ param: null, cookie: null, guess: "DE" })).toEqual({
      mode: "country", country: "DE", city: null, source: "guess",
    });
  });

  it("«весь мир» выбирается явно и догадку перебивает", () => {
    expect(resolveScope({ param: { mode: "world", country: null, city: null }, cookie: "AT", guess: "DE" }).mode).toBe("world");
    expect(resolveScope({ param: null, cookie: SCOPE_WORLD, guess: "DE" }).mode).toBe("world");
  });

  it("не знаем ничего — весь мир, а не выдуманная страна", () => {
    expect(resolveScope({ param: null, cookie: null, guess: null })).toEqual({
      mode: "world", country: null, city: null, source: "none",
    });
  });

  it("негодная cookie читается как её отсутствие", () => {
    expect(resolveScope({ param: null, cookie: "hacker", guess: "DE" }).country).toBe("DE");
  });
});

describe("scopeWhereCountry", () => {
  it("страна предложения или страна предприятия при пустом списке (правило EG)", () => {
    const w = scopeWhereCountry("AT");
    expect(w).toEqual({
      OR: [
        { sellCountries: { has: "AT" } },
        { sellCountries: { isEmpty: true }, company: { OR: [{ countryCode: "AT" }, { countryCode: null, country: "AT" }] } },
      ],
    });
  });
});
