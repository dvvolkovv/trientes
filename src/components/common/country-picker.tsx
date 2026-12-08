"use client";

import { useMemo, useState } from "react";
import { useLocale } from "next-intl";
import { COUNTRIES } from "@/lib/countries";
import { EMBARGO_COUNTRIES } from "@/lib/export-control/embargo";

/**
 * Выбор нескольких стран: поиск, чипы под палец, выбранные первыми (приём `CoinPicker`
 * из BX). Второго вида выбора стран в проекте не заводим — тот же компонент служит
 * экспортному блоку производителя и странам продаж продавца.
 *
 * Страна под комплексным эмбарго в списке **не предлагается** там, где её всё равно
 * отвергнет действие (`hideEmbargoed`): кнопка-обманка хуже её отсутствия (правило BI).
 */
export function CountryPicker({
  value,
  onChange,
  label,
  hint,
  searchPlaceholder,
  hideEmbargoed = false,
  disabled = false,
  max = 60,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  label: string;
  hint?: string;
  searchPlaceholder: string;
  hideEmbargoed?: boolean;
  disabled?: boolean;
  max?: number;
}) {
  const [query, setQuery] = useState("");
  const locale = useLocale();
  const banned = useMemo(() => new Set(hideEmbargoed ? EMBARGO_COUNTRIES : []), [hideEmbargoed]);
  /**
   * Имя страны на языке страницы. Реестр `COUNTRIES` держит английские имена, и живой
   * прогон EP увидел на одном экране «DE · Germany» в выборе стран и «Германия» в
   * соответствии ниже — одна вещь двумя словами (болезнь BQ).
   */
  const names = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: "region" });
    } catch {
      return null;
    }
  }, [locale]);
  const label2 = (code: string, fallback: string) => names?.of(code) ?? fallback;

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pool = COUNTRIES.filter((c) => !banned.has(c.code));
    // Поиск идёт и по английскому имени реестра, и по имени на языке страницы: человек
    // набирает то слово, которое видит.
    const found = q
      ? pool.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            (names?.of(c.code) ?? "").toLowerCase().includes(q) ||
            c.code.toLowerCase() === q,
        )
      : pool;
    const chosen = found.filter((c) => value.includes(c.code));
    const rest = found.filter((c) => !value.includes(c.code));
    // Без поиска длинный список стран не разворачиваем: выбранные плюс первая горстка.
    return [...chosen, ...(q ? rest : rest.slice(0, 12))];
  }, [query, value, banned, names]);

  function toggle(code: string) {
    if (value.includes(code)) onChange(value.filter((c) => c !== code));
    else if (value.length < max) onChange([...value, code]);
  }

  return (
    <div className="space-y-2">
      <span className="text-[12.5px] font-semibold">{label}</span>
      {hint ? <p className="text-[12.5px] text-muted leading-tight">{hint}</p> : null}
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={searchPlaceholder}
        disabled={disabled}
        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
      />
      <div className="flex flex-wrap gap-1.5">
        {list.map((c) => {
          const on = value.includes(c.code);
          return (
            <button
              key={c.code}
              type="button"
              disabled={disabled}
              onClick={() => toggle(c.code)}
              className={`min-h-11 rounded-lg border px-3 py-2 text-[12.5px] leading-tight ${
                on ? "border-accent bg-accent/10 font-semibold" : "border-border"
              }`}
            >
              {c.code} · {label2(c.code, c.name)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
