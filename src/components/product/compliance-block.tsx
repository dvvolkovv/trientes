import { getTranslations, getLocale } from "next-intl/server";
import { countryName } from "@/lib/countries";
import type { ComplianceResult } from "@/lib/country/compliance";

/**
 * Соответствие по странам (ТЗ WPP 17, слайс EP) — серверный блок: правило чистое и
 * считается на сервере, а слова берутся на языке страницы.
 *
 * **Это указатель, а не калитка.** Ничего не гасит: продажу в страну гасит экспортный
 * блок EG, а здесь платформа говорит, чего не хватает именно для этой страны. Поэтому и
 * вид у блока спокойный: строка «ещё нужно», а не красный отказ.
 */
export async function ComplianceBlock({
  results,
  heading,
}: {
  results: ComplianceResult[];
  heading?: boolean;
}) {
  const t = await getTranslations("compliance");
  const locale = await getLocale();
  // Страну и язык зовём на языке страницы, а не ключом реестра: «Germany» и «de» на
  // русском экране — ровно та болезнь, которую живой прогон EI ловил у списка стран.
  const region = (() => {
    try {
      return new Intl.DisplayNames([locale], { type: "region" });
    } catch {
      return null;
    }
  })();
  const language = (() => {
    try {
      return new Intl.DisplayNames([locale], { type: "language" });
    } catch {
      return null;
    }
  })();
  const countryLabel = (code: string) => region?.of(code) ?? countryName(code) ?? code;
  if (results.length === 0) return null;

  return (
    <section className="mt-6">
      {heading === false ? null : (
        <h3 className="text-xs uppercase tracking-[0.2em] text-muted mb-2">{t("heading")}</h3>
      )}
      <ul className="flex flex-col gap-3">
        {results.map((r) => (
          <li key={r.country} className="border border-hairline rounded-md p-3">
            <div className="font-medium text-sm">
              {countryLabel(r.country)}
              {r.items.length === 0 ? <span className="text-muted"> · {t("allGood")}</span> : null}
            </div>
            {r.items.length > 0 ? (
              <ul className="mt-2 flex flex-col gap-1 text-[13px]">
                {r.items.map((item, i) => (
                  <li key={`${item.code}-${i}`} className="text-muted break-words">
                    {t(`item.${item.code}`, {
                      mark: item.mark ?? "",
                      language: item.language ? (language?.of(item.language) ?? item.language) : "",
                      days: item.days ?? 0,
                      months: item.months ?? 0,
                    })}
                  </li>
                ))}
              </ul>
            ) : null}
            {r.note ? <p className="mt-2 text-[12px] text-muted break-words">{r.note}</p> : null}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[11px] text-muted">{t("disclaimer")}</p>
    </section>
  );
}
