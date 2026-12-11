"use client";

/**
 * Имена стран, посчитанные сервером (разбор — `src/lib/country-label.ts`).
 *
 * Карта кладётся раскладкой локали один раз: страна называется в десятке мест
 * (паспорт, прайс, страновые условия, профили стран, выбор стран), и провайдер
 * «только там, где нужно» означал бы место, где о нём забудут, — а забытое
 * место вернёт расхождение имён и ошибку гидратации.
 */

import { createContext, useContext, type ReactNode } from "react";
import type { CountryNames } from "@/lib/country-label";

const Ctx = createContext<CountryNames>({});

export function CountryNamesProvider({ names, children }: { names: CountryNames; children: ReactNode }) {
  return <Ctx.Provider value={names}>{children}</Ctx.Provider>;
}

/**
 * Имя страны по коду. Код, которого в карте нет (она построена по реестру
 * `COUNTRIES`), показывается как есть: «XX» честнее выдуманного имени.
 */
export function useCountryName(): (code: string | null | undefined) => string {
  const names = useContext(Ctx);
  return (code) => {
    const upper = (code ?? "").trim().toUpperCase();
    if (upper === "") return "";
    return names[upper] ?? upper;
  };
}
