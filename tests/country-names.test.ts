import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COUNTRIES } from "@/lib/countries";
import { countryLabel, countryNames } from "@/lib/country-label";

/**
 * Имя страны считает сервер, и это **граница**, а не договорённость.
 *
 * У Node и у браузера свои версии ICU: живой замер 11 декабря на странице
 * правки паспорта дал «Фолклендские о-ва» на сервере против «Фолклендские
 * (Мальвинские) о-ва» в браузере и «Гонконг (САР)» против «Гонконг». Для React
 * это расхождение текста при гидратации (#418), для человека — два разных имени
 * одной страны на одном экране. Поэтому клиентский компонент зовёт
 * `useCountryName()`, а `Intl.DisplayNames` по регионам в нём не компилируется
 * мимо: забытое место вернуло бы ту же болезнь молча.
 */

const SRC = join(process.cwd(), "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

describe("имя страны — один автор", () => {
  it("клиентские файлы региональный Intl.DisplayNames не зовут", () => {
    const guilty: string[] = [];
    for (const file of walk(SRC)) {
      const text = readFileSync(file, "utf8");
      if (!text.includes('"use client"')) continue;
      if (/DisplayNames\([^)]*\{\s*type:\s*"region"/.test(text)) {
        guilty.push(file.slice(SRC.length + 1));
      }
    }
    expect(guilty, `зовите useCountryName(): ${guilty.join(", ")}`).toEqual([]);
  });

  it("карта покрывает весь реестр стран и ничего лишнего", () => {
    const names = countryNames("ru");
    expect(Object.keys(names)).toHaveLength(COUNTRIES.length);
    for (const c of COUNTRIES) expect(names[c.code]).toBeTruthy();
  });

  it("имя считается на языке страницы", () => {
    expect(countryLabel("ru", "DE")).toBe("Германия");
    expect(countryLabel("en", "DE")).toBe("Germany");
  });

  it("регистр и пробелы кода не важны, пустой код — пустая строка", () => {
    expect(countryLabel("en", " de ")).toBe("Germany");
    expect(countryLabel("en", null)).toBe("");
    expect(countryLabel("en", "")).toBe("");
  });

  it("незнакомый код показывается как есть: «XX» честнее выдуманного имени", () => {
    expect(countryLabel("en", "ZZ")).toBe("ZZ");
  });
});
