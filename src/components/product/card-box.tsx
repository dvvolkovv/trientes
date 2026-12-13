import type { ReactNode } from "react";
import { CardIcon, type CardIconName } from "@/components/company-card/icons";

/**
 * Один ящик карточки покупателя (слайс FY).
 *
 * Нативный `<details>`, а не своё состояние React, и причин три: содержимое остаётся в
 * разметке, то есть его видит поисковик и находит поиск по странице; ящик открывается
 * без JavaScript; а «открыт ровно один» — надстройка поверх (`BoxGroup`), а не условие
 * существования раздела.
 *
 * `id` ящика — **тот же якорь**, что был у раздела до слайса (`schedule`,
 * `where-to-buy`, `reviews`, `nearby`): по ним ведут главное действие карточки, ссылки
 * из кабинета отзывов и письма. Второго набора адресов не заводим.
 */
export function CardBox({
  id,
  icon,
  title,
  note = null,
  open = false,
  children,
}: {
  id: string;
  icon: CardIconName;
  title: string;
  /** Что видно, не открывая: «4 занятия на этой неделе», «4,6 ★ · 12 отзывов». */
  note?: ReactNode;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details
      id={id}
      data-card-box
      open={open}
      className="group border-b border-hairline scroll-mt-16 open:bg-card"
    >
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 [&::-webkit-details-marker]:hidden">
        <CardIcon name={icon} className="h-5 w-5 shrink-0 text-muted group-open:text-accent" />
        <span className="min-w-0 flex-1">
          <b className="block text-[15px] font-semibold leading-tight">{title}</b>
          {note ? <i className="mt-0.5 block text-[12.5px] not-italic text-muted">{note}</i> : null}
        </span>
        <CardIcon
          name="chevron"
          className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-90 rtl:-scale-x-100 rtl:group-open:-rotate-90"
        />
      </summary>
      <div className="px-4 pb-6 pt-1">{children}</div>
    </details>
  );
}
