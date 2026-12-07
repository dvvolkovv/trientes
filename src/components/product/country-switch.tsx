"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { BUYER_COUNTRY_COOKIE } from "@/lib/products/country-terms";

/**
 * Выбор страны покупателем (ТЗ WPP 12.5 «покупатель видит условия своей страны»),
 * слайс EI.
 *
 * Страну мы **не угадываем**: гео-IP базы в проекте нет, страны доставки покупателя в
 * данных нет (решения DR и EG), а язык страной не является («en» — где?). Поэтому это
 * выбор человека: cookie ставит браузер и обновляет страницу — тот же приём, что
 * возрастная заслонка EH, потому что cookie из серверного компонента Next не выставить.
 *
 * Перечислены страны, в которые продавцы этого паспорта объявили продажу: показывать
 * весь мир значило бы предлагать выбор, за которым ничего нет (правило BI).
 */
export function CountrySwitch({
  countries,
  current,
  label,
  names,
}: {
  countries: string[];
  current: string | null;
  label: string;
  /** Названия на языке страницы: считает их сервер, чтобы разметка не расходилась. */
  names: Record<string, string>;
}) {
  const router = useRouter();
  // Пока страница перечитывается, кнопки приглушены — но **сами собой** оживают, когда
  // переход закончился: свой флаг «занято» живой прогон поймал отключившим переключатель
  // навсегда, то есть страну нельзя было сменить дважды.
  const [pending, start] = useTransition();

  function pick(code: string) {
    const year = 365 * 24 * 60 * 60;
    document.cookie = `${BUYER_COUNTRY_COOKIE}=${code}; path=/; max-age=${year}; SameSite=Lax`;
    start(() => router.refresh());
  }

  return (
    <div className="mb-3">
      <span className="text-[10.5px] uppercase tracking-wider text-muted">{label}</span>
      <div className="mt-1 flex flex-wrap gap-2">
        {countries.map((code) => {
          const on = code === current;
          return (
            <button
              key={code}
              type="button"
              onClick={() => pick(code)}
              disabled={on || pending}
              aria-pressed={on}
              className={`min-h-11 rounded-full border px-3 text-[12.5px] ${
                on ? "border-accent bg-accent/10 font-semibold" : "border-hairline hover:border-accent"
              } ${pending ? "opacity-60" : ""}`}
            >
              {names[code] ?? code}
            </button>
          );
        })}
      </div>
    </div>
  );
}
