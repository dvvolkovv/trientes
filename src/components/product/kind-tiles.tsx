"use client";

import { useTranslations } from "next-intl";
import { CardIcon } from "@/components/company-card/icons";
import { ADMIN_TILE_CHOICE } from "@/lib/admin-ui";
import { KIND_SPECS, PRODUCT_KINDS } from "@/lib/products/kinds";

/**
 * Тип позиции плитками (ТЗ WPP, шаг 2 мастера: «крупные плитки с иконками»), слайс DG.
 *
 * Плитки, а не выпадающий список: выбор типа — первое решение о позиции, и он меняет
 * дальше и поля шаблона, и единицу продажи, и кнопку покупателя. Список высотой 28 px
 * прятал бы это решение (та же жалоба, которую закрыл AN, а затем BM у типов точек).
 *
 * Вид — `ADMIN_TILE` из общего модуля правил вида: своей копии правил не заводим
 * (болезнь списка локалей, уборка AU).
 */
export function KindTiles({
  value,
  onChange,
  only,
}: {
  value: string;
  onChange: (kind: string) => void;
  /**
   * Какие типы показать и в каком порядке (слайс FX): мастер ставит первыми те, что
   * бывают у этого рода занятий. Не передали — показываем все, как было.
   */
  only?: readonly string[];
}) {
  const t = useTranslations("products");
  const shown = only ? only.filter((k) => (PRODUCT_KINDS as readonly string[]).includes(k)) : PRODUCT_KINDS;
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
      {shown.map((k) => {
        const active = value === k;
        return (
          <button
            key={k}
            type="button"
            onClick={() => onChange(k)}
            aria-pressed={active}
            className={`${ADMIN_TILE_CHOICE} ${active ? "border-accent" : ""} text-start`}
          >
            <span className="flex items-start gap-2">
              <CardIcon name={KIND_SPECS[k as keyof typeof KIND_SPECS].icon} className="h-5 w-5 shrink-0" />
              {/* Имя типа переносится: по-русски «Занятие или мероприятие» в колонку
                  280-пиксельного экрана одной строкой не влезает и уезжало вбок
                  (найдено измерением, а не глазом). */}
              <span className="font-medium min-w-0 break-words leading-snug">{t(`kind.${k}`)}</span>
            </span>
            <span className="block text-[11px] text-muted mt-1 leading-snug">{t(`kindAbout.${k}`)}</span>
          </button>
        );
      })}
    </div>
  );
}
