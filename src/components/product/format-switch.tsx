import Link from "next/link";

/**
 * Сегментированный переключатель видов занятия (ТЗ конструктора занятий,
 * «Переключатель в карточке»), слайс DY.
 *
 * Отдельный компонент, а не чипы `VariantPicker`: у вида **фиксированные слова** («В
 * студии · Онлайн · Видеокурс») и фиксированный порядок, потому что это один и тот же
 * вопрос у всех направлений, тогда как чипы показывают значения продавца (размер,
 * объём). Сегменты — ссылки: у вида свой адрес, своя цена и свои отзывы, и ТЗ просит
 * «своя ссылка у каждого вида» (`?variant=`); переход мягкий, без перезагрузки.
 */
export type FormatOption = {
  format: string;
  label: string;
  href: string;
  current: boolean;
};

export function FormatSwitch({ options, hint }: { options: FormatOption[]; hint?: string | null }) {
  // Один вид — переключать нечего: кнопка, которая ведёт сама на себя, обманка (BI).
  if (options.length < 2) return null;
  return (
    <section className="mb-5">
      <div
        role="group"
        className="flex w-full overflow-hidden rounded-xl border border-hairline bg-card"
      >
        {options.map((o) => (
          <Link
            key={o.format}
            href={o.href}
            aria-current={o.current ? "true" : undefined}
            // 48 px и во всю ширину: это цель под палец, как действия очередей (AN).
            className={`flex min-h-12 flex-1 items-center justify-center px-2 py-2 text-center text-[13px] leading-tight ${
              o.current ? "bg-accent text-accent-foreground font-semibold" : "hover:bg-hairline/40"
            }`}
          >
            {o.label}
          </Link>
        ))}
      </div>
      {hint ? <p className="mt-2 text-[12px] text-muted">{hint}</p> : null}
    </section>
  );
}
