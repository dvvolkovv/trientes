import Link from "next/link";
import { HelpLink } from "@/components/help/help-link";

/**
 * Вид списка шагов-указателей: лестница настройки товара (BM) и полоса запуска предприятия
 * (GT) рисуются **одной** разметкой. Слова подставляет вызывающий — у него свои области
 * перевода, а вид один: вторая копия правил вида разошлась бы с первой (болезнь AU).
 *
 * Шаг — не кнопка «сделать за меня», а указатель: куда идти и почему это пока ничего не
 * изменит (правило BI).
 */
export type StepTone = "done" | "todo" | "muted";

export type StepRow = {
  key: string;
  /** Знак в кружке: «✓», «–» или номер шага. */
  mark: string;
  tone: StepTone;
  title: string;
  hint?: string | null;
  /** Куда ведёт шаг. Пусто — никуда: он ждёт платформу или уже пройден. */
  href?: string | null;
  /**
   * Адрес справки «ℹ Что это?» (слайс IE). Значок стоит **рядом** со строкой шага:
   * строка целиком ссылка, и ссылка внутри ссылки невалидна.
   */
  helpHref?: string | null;
  helpLabel?: string;
};

const TONES: Record<StepTone, string> = {
  done: "border-up/40 bg-up/10 text-up",
  todo: "border-accent/40 bg-accent/10 text-accent",
  muted: "border-hairline bg-bg-tint text-muted",
};

export function StepList({
  heading,
  progress,
  rows,
}: {
  heading: string;
  /** Строка «3 из 6» справа от заголовка. Пусто — полосы у этого списка нет. */
  progress?: string | null;
  rows: StepRow[];
}) {
  return (
    <section className="rounded-[22px] border border-hairline bg-card p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-xs uppercase tracking-[0.2em] text-muted">{heading}</h2>
        {progress ? <span className="num text-[13px] text-muted">{progress}</span> : null}
      </div>
      <ol className="space-y-2">
        {rows.map((row) => {
          const body = (
            <div className="flex items-start gap-3">
              <span
                className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[12px] font-bold ${TONES[row.tone]}`}
              >
                {row.mark}
              </span>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold leading-tight">{row.title}</div>
                {row.hint ? (
                  <div className="mt-0.5 text-[11.5px] leading-snug text-muted">{row.hint}</div>
                ) : null}
              </div>
            </div>
          );
          return (
            <li key={row.key} className="relative">
              {row.href ? (
                <Link
                  href={row.href}
                  className="block rounded-[14px] border border-hairline p-3 pe-12 transition-colors hover:border-accent/60"
                >
                  {body}
                </Link>
              ) : (
                <div className="rounded-[14px] border border-hairline p-3 pe-12">{body}</div>
              )}
              {row.helpHref ? (
                <HelpLink href={row.helpHref} label={row.helpLabel ?? "?"} className="end-1 top-1/2 -translate-y-1/2" />
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
