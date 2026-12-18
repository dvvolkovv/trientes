import { getTranslations } from "next-intl/server";
import { StepList, type StepRow } from "@/components/cabinet/step-list";
import type { LadderStep } from "@/lib/products/ladder";

/**
 * Лестница настройки товара на экране (слайс BM). Ступень — не кнопка «сделать за
 * меня», а указатель: куда идти и почему это пока ничего не изменит.
 *
 * Вид берётся из `StepList` — той же разметки, которой нарисована полоса запуска
 * предприятия (GT): две копии одного списка разошлись бы (урок BX).
 */
export async function ProductLadder({
  steps,
  hrefs,
  done,
  total,
}: {
  steps: LadderStep[];
  /** Куда ведёт каждая ступень. Пусто — ступень на этой же странице. */
  hrefs: Partial<Record<string, string>>;
  done: number;
  total: number;
}) {
  const t = await getTranslations("cabinetProducts.ladder");

  const rows: StepRow[] = steps.map((step, i) => ({
    key: step.key,
    mark: step.state === "done" ? "✓" : step.state === "blocked" ? "–" : String(i + 1),
    tone: step.state === "done" ? "done" : step.state === "blocked" ? "muted" : "todo",
    title: t(`step.${step.key}`),
    hint:
      step.state === "done"
        ? t(`doneHint.${step.key}`)
        : step.state === "blocked"
          ? t("blocked", { step: t(`step.${step.blockedBy ?? "offer"}`) })
          : step.missing && step.missing.length > 0
            ? t("missing", { list: step.missing.map((m) => t(`need.${m}`)).join(", ") })
            : t(`todoHint.${step.key}`),
    href: hrefs[step.key] ?? null,
  }));

  return <StepList heading={t("heading")} progress={t("progress", { done, total })} rows={rows} />;
}
