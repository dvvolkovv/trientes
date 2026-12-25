import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ADMIN_BUTTON } from "@/lib/admin-ui";
import type { Strip, StripStepKey } from "@/lib/products/stage-strip";

/**
 * Полоса стадий товара (слайс IQ). Шаги — указатель, а не калитка (приём лестницы BM):
 * ни один не запирает формы ниже. Кнопка следующего действия одна — по первому
 * непройденному обязательному шагу; ведёт туда, где шаг делается.
 *
 * Шаг без двери (`hrefs[key]` пусто) кнопкой не становится: у сотрудника без права на
 * оплату ссылка вела бы в 404, а кнопка, которая никуда не ведёт, — обманка (правило BI).
 */
export async function StageStrip({
  strip,
  hrefs,
}: {
  strip: Strip;
  hrefs: Partial<Record<StripStepKey, string>>;
}) {
  const t = await getTranslations("cabinetProducts.strip");
  const next = strip.next;
  const nextHref = next ? hrefs[next] : undefined;
  // У занятия путь ведёт к записи, а не к продаже (слайс IY): шаг «Расписание» и есть
  // признак, по которому полоса меняет слова, — второго входа не нужно.
  const booking = strip.steps.some((s) => s.key === "schedule");
  const label = (k: StripStepKey) => (booking && k === "live" ? t("step.liveBooking") : t(`step.${k}`));
  return (
    <section className="mb-6 rounded-[22px] border border-hairline bg-card p-4" aria-label={booking ? t("headingBooking") : t("heading")}>
      <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{booking ? t("headingBooking") : t("heading")}</h2>
      <ol className="grid grid-cols-3 sm:grid-cols-6 gap-2">
        {strip.steps.map((step, i) => {
          const done = step.state === "done";
          const current = step.key === next;
          const tone = done
            ? "border-emerald-500/40 text-foreground"
            : current
              ? "border-accent text-foreground"
              : "border-hairline text-muted";
          return (
            <li
              key={step.key}
              className={`min-w-0 rounded-[14px] border px-2 py-2 text-center ${tone}`}
              aria-current={current ? "step" : undefined}
            >
              <span className={`num block text-sm ${done ? "text-emerald-500" : ""}`} aria-hidden>
                {done ? "✓" : step.state === "stopped" ? "‖" : i + 1}
              </span>
              <span className="block text-[12px] leading-tight break-words">{label(step.key)}</span>
              {step.optional && !done ? (
                <span className="block text-[11px] text-muted leading-tight">{t("optional")}</span>
              ) : null}
            </li>
          );
        })}
      </ol>
      {next ? (
        <div className="mt-3">
          <p className="text-[13px] text-muted mb-2">
            {strip.steps.find((s) => s.key === next)?.state === "stopped" ? t("stopped") : t(`hint.${next}`)}
          </p>
          {/* Якорь на этой же странице — обычная ссылка: `Link` Next на `#…` к блоку не
              прокручивает (поймано живым прогоном IQ). */}
          {nextHref ? (
            nextHref.startsWith("#") ? (
              <a href={nextHref} className={ADMIN_BUTTON}>
                {t(`action.${next}`)}
              </a>
            ) : (
              <Link href={nextHref} className={ADMIN_BUTTON}>
                {t(`action.${next}`)}
              </Link>
            )
          ) : null}
        </div>
      ) : (
        <p className="text-[13px] text-muted mt-3">{booking ? t("allDoneBooking") : t("allDone")}</p>
      )}
    </section>
  );
}
