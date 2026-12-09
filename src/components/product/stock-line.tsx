"use client";

import { useTranslations } from "next-intl";
import type { StockView } from "@/lib/products/stock-visibility";

/**
 * Наличие так, как его разрешил показать продавец (ТЗ WPP раздел 7, слайс EX): точное
 * число, полоса «есть / мало / нет» или строка «продавец не раскрывает».
 *
 * Один компонент на четыре места — «Где взять», витрина предприятия, «где есть рядом» и
 * блок цены карточки: вторая сборка той же строки разошлась бы с первой (урок BX о двух
 * сборках одной витрины).
 *
 * У услуги наличия нет вовсе (`kind: "none"`), и строки о нём тоже: «нет в наличии» у
 * занятия по записи — неправда (правило BC).
 */
export function StockLine({
  stock,
  unit,
  className = "text-[12px] text-muted mt-0.5",
  tag = "div",
}: {
  stock: StockView;
  unit: string;
  className?: string;
  /** Внутри абзаца нужен `span`: `div` в `<p>` — негодная разметка. */
  tag?: "div" | "span";
}) {
  const t = useTranslations("products.stock");
  // Короткая единица, а не полная: «Осталось: 11 штука» не согласуется ни в одном
  // языке, а ICU-множественное прогон переводов не осиливает (находки BD, BQ, BX).
  // Прецедент другой формы того же слова — короткие имена дней (`dayShort`) в BN.
  const tu = useTranslations("products.stock.unit");

  const Tag = tag;
  if (stock.kind === "none") return null;
  if (stock.kind === "hidden") return <Tag className={className}>{t("hidden")}</Tag>;
  if (stock.kind === "exact") {
    // Число — со слов продавца, и это сказано тут же: остаток мы не проверяли (BC).
    return (
      <Tag className={`${className} num`}>
        {t("exact", { qty: stock.qty, unit: tu(unit) })} · {t("sellerSays")}
      </Tag>
    );
  }
  return <Tag className={className}>{t(`band.${stock.band}`)}</Tag>;
}
