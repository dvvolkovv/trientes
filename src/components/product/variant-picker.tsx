import Link from "next/link";

/**
 * Переключатель вариантов на карточке покупателя (ТЗ WPP 12.1), слайс DT.
 *
 * Чипы — ссылки, а не состояние браузера: у варианта свой адрес, свой штрихкод, своя
 * цена, свой остаток и свои отзывы, и спрятать их за состоянием значило бы отнять у них
 * ссылку и поисковую выдачу. ТЗ «не уходя со страницы» — о том, чтобы не искать товар в
 * каталоге заново; переход мягкий, без перезагрузки.
 *
 * Подписи считает страница (она знает язык и шаблон), сюда приходят готовые строки:
 * второй разбор шаблона в браузере разошёлся бы с первым.
 */
export type PickerAxis = {
  key: string;
  label: string;
  options: { value: string; label: string; href: string; current: boolean }[];
};

export function VariantPicker({
  axes,
  model,
  hint,
}: {
  axes: PickerAxis[];
  /** У варианта — ссылка на модель; у модели пусто. */
  model?: { name: string; href: string; label: string } | null;
  /** Строка над чипами: у модели «выберите вариант», у варианта — чем он отличается. */
  hint?: string | null;
}) {
  if (axes.length === 0) return null;
  return (
    <section className="mb-5">
      {model ? (
        <p className="mb-2 text-[12px] text-muted">
          <Link href={model.href} className="text-accent hover:underline">
            {model.label}: {model.name}
          </Link>
        </p>
      ) : null}
      {hint ? <p className="mb-2 text-[12px] text-muted">{hint}</p> : null}
      <div className="flex flex-col gap-3">
        {axes.map((axis) => (
          <div key={axis.key}>
            <p className="mb-1 text-[11px] uppercase tracking-[0.14em] text-muted">{axis.label}</p>
            <div className="flex flex-wrap gap-2">
              {axis.options.map((option) => (
                <Link
                  key={`${axis.key}:${option.value}`}
                  href={option.href}
                  aria-current={option.current ? "true" : undefined}
                  // 44 px и не меньше: это цель под палец, а не подчёркнутое слово (AN).
                  className={`inline-flex h-11 min-w-[56px] items-center justify-center rounded-full border px-4 text-sm ${
                    option.current
                      ? "border-accent bg-accent text-accent-foreground font-semibold"
                      : "border-hairline bg-card hover:border-accent"
                  }`}
                >
                  {option.label}
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
