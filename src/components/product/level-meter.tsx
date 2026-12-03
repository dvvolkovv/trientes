"use client";

import { useTranslations } from "next-intl";
import type { LevelResult } from "@/lib/products/level";

/**
 * Указатель уровня полноты L1–L4 (ТЗ WPP, раздел 5), слайс DG.
 *
 * Не процент, а **что дальше**: четыре ступени и список недостающего для следующей.
 * Процент заполнения ничего не говорит человеку о том, какое поле открыть; тот же разбор,
 * по которому лестница товара BM показывает ступени, а не прогресс-бар.
 *
 * L4 называется честно: подтверждение эксперта в проекте пока не выдаёт никто.
 */
export function LevelMeter({ result }: { result: LevelResult }) {
  const t = useTranslations("products");
  return (
    <section className="rounded-[22px] border border-hairline bg-card p-4 space-y-3">
      <div className="flex items-center gap-2">
        {([1, 2, 3, 4] as const).map((n) => (
          <span
            key={n}
            className={`flex h-8 flex-1 items-center justify-center rounded-full text-[12px] font-semibold ${
              n <= result.level ? "bg-accent text-accent-foreground" : "border border-hairline text-muted"
            }`}
          >
            L{n}
          </span>
        ))}
      </div>
      <p className="text-sm">
        <span className="font-semibold">{t(`level.name.${result.level}`)}</span>
        {result.next ? <span className="text-muted"> · {t("level.next", { level: result.next })}</span> : null}
      </p>
      {result.missingForNext.length > 0 ? (
        <ul className="list-disc list-inside text-[13px] text-muted">
          {result.missingForNext.map((m) => (
            <li key={m}>{m.startsWith("attr:") ? t(`attr.${m.slice(5)}`) : t(`levelMissing.${m}`)}</li>
          ))}
        </ul>
      ) : null}
      {result.next === 4 ? <p className="text-[11px] text-muted">{t("level.l4Note")}</p> : null}
    </section>
  );
}
