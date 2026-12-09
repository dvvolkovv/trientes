/**
 * Состояние паспорта глазами покупателя (ТЗ WPP 12.3, слайс DV).
 *
 * Три разные вещи и три разных голоса: **отзыв партии** — громко, с партиями, причиной и
 * инструкцией, потому что он про опасность; **снято с производства** — спокойная строка,
 * потому что торговать остатками законно; **заменено новой моделью** — ссылка, потому что
 * человеку есть куда идти. Смешай их в одну плашку — и либо «больше не выпускаем» напугает,
 * либо «не используйте» потеряется.
 */
import Link from "next/link";
import { useTranslations } from "next-intl";

export type LifecycleView = {
  locale: string;
  discontinuedAt: Date | null;
  discontinuedNote: string | null;
  replacedBy: { slug: string; name: string; publishedAt: Date | null } | null;
  /** Отзыв уже показан адресно — здесь его не повторяем (слайс FA). */
  hideRecall?: boolean;
  recall: {
    mode: string;
    scope: string;
    batches: string | null;
    reason: string;
    instruction: string;
  } | null;
};

export function LifecycleBanner({ view }: { view: LifecycleView }) {
  const t = useTranslations("products.lifecycle");
  const { replacedBy, discontinuedAt } = view;
  // Пришёл по метке с упаковки, и его партия отозвана (слайс FA): адресный блок уже
  // назвал причину и инструкцию, а два блока об одном читаются как два события
  // (правило CV «один факт — одно место»). Прочие состояния остаются: они о другом.
  const recall = view.hideRecall ? null : view.recall;
  // Ссылка на черновик вела бы в 404 у всех, кроме его команды: такой замены для
  // покупателя не существует (правило `checkReplacement`).
  const next = replacedBy && replacedBy.publishedAt ? replacedBy : null;
  if (!recall && !next && !discontinuedAt) return null;

  return (
    <div className="mb-5 space-y-3">
      {recall ? (
        <div className="rounded-[14px] border border-danger bg-danger/5 p-4">
          <p className="text-[15px] font-semibold text-danger">
            {recall.mode === "BLOCK" ? t("recallBlockTitle") : t("recallTitle")}
          </p>
          <dl className="mt-2 space-y-1.5 text-[12.5px] leading-snug">
            {recall.scope === "BATCHES" && recall.batches ? (
              <div>
                <dt className="text-[11px] uppercase tracking-[0.15em] text-muted">{t("batches")}</dt>
                <dd className="font-mono">{recall.batches}</dd>
              </div>
            ) : (
              <div>
                <dt className="text-[11px] uppercase tracking-[0.15em] text-muted">{t("batches")}</dt>
                <dd>{t("allBatches")}</dd>
              </div>
            )}
            <div>
              <dt className="text-[11px] uppercase tracking-[0.15em] text-muted">{t("reason")}</dt>
              <dd>{recall.reason}</dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-[0.15em] text-muted">{t("instruction")}</dt>
              <dd className="font-medium">{recall.instruction}</dd>
            </div>
          </dl>
          {/* «Продавать нельзя никому» было бы ложью сразу дважды: при виде «снять с
              продажи» торгует подтвердивший проверку (DV), а при **адресном** отзыве —
              тот, у кого этих партий нет вовсе (слайс EZ). Поэтому у перечисленных
              партий свои слова. */}
          <p className="mt-2 text-[12px] leading-snug text-muted">
            {t(
              recall.scope === "BATCHES"
                ? recall.mode === "BLOCK"
                  ? "recallBatchesBlocked"
                  : "recallBatchesStopped"
                : recall.mode === "BLOCK"
                  ? "recallSalesBlocked"
                  : "recallSalesStopped",
            )}
          </p>
        </div>
      ) : null}

      {next ? (
        <p className="rounded-[14px] border border-hairline p-3 text-[12.5px] leading-snug">
          {t("replacedBy")}{" "}
          <Link href={`/${view.locale}/product/${next.slug}`} className="underline">
            {next.name}
          </Link>
        </p>
      ) : null}

      {discontinuedAt && !view.recall ? (
        <p className="rounded-[14px] border border-hairline p-3 text-[12.5px] leading-snug text-muted">
          {t("discontinued")}
          {view.discontinuedNote ? ` · ${view.discontinuedNote}` : ""}
        </p>
      ) : null}
    </div>
  );
}
