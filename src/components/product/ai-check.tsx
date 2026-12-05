"use client";

import { createContext, useContext, useMemo, useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { checkProductWithAi } from "@/app/actions/product-ai";
import type { AiFinding, AiVerdict, FindingField } from "@/lib/products/ai-check";
import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * ИИ-проверка паспорта в редакторе (ТЗ WPP 13.1), слайс DQ.
 *
 * Результат виден **в двух местах из одного источника**: сводкой в панели и строкой под
 * самим полем («рядом с полем», дословно ТЗ). Поэтому замечания живут в контексте, а не
 * копией списка в каждой секции — вторая копия разошлась бы с первой (урок BX).
 */

type AiState = {
  verdict: AiVerdict | null;
  findings: AiFinding[];
  /** Служебная причина: продавцу из неё показываем только «кадр не прочитан». */
  note: string | null;
  /** Устарела ли записанная проверка: поля правили после неё (приём DL). */
  stale: boolean;
};

const AiFindingsContext = createContext<AiFinding[]>([]);

export function AiFindingsProvider({ findings, children }: { findings: AiFinding[]; children: ReactNode }) {
  return <AiFindingsContext.Provider value={findings}>{children}</AiFindingsContext.Provider>;
}

const SEVERITY_CLASS: Record<AiFinding["severity"], string> = {
  block: "text-red-500",
  review: "text-amber-500",
  note: "text-muted",
};

/** Замечания по одному полю — под самим полем. Нет замечаний — нет и строки. */
export function FieldFindings({ field }: { field: FindingField }) {
  const all = useContext(AiFindingsContext);
  const mine = all.filter((f) => f.field === field);
  if (mine.length === 0) return null;
  return (
    <ul className="space-y-1">
      {mine.map((f, i) => (
        <li key={`${f.field}-${i}`} className={`text-[12px] ${SEVERITY_CLASS[f.severity]}`}>
          {f.message}
        </li>
      ))}
    </ul>
  );
}

export type StoredAiCheck = {
  verdict: AiVerdict;
  findings: AiFinding[];
  note?: string | null;
  stale: boolean;
  checkedAt: string;
};

/**
 * Состояние проверки держит тот, кто рисует форму: панель и поля обязаны показывать одно
 * и то же, а правка поля делает прежний результат устаревшим в ту же секунду.
 */
export function useAiCheck(
  companyId: string,
  productId: string | null,
  initial: StoredAiCheck | null,
  locale: string,
) {
  const [state, setState] = useState<AiState>({
    verdict: initial?.verdict ?? null,
    findings: initial?.findings ?? [],
    note: initial?.note ?? null,
    stale: initial?.stale ?? false,
  });
  const [error, setError] = useState<string | null>(null);
  const [cached, setCached] = useState(false);
  const [pending, start] = useTransition();

  function run() {
    if (!productId) return;
    setError(null);
    start(async () => {
      const r = await checkProductWithAi(companyId, productId, locale);
      if (!r.ok) {
        setError(r.reason);
        return;
      }
      setCached(r.cached);
      setState({ verdict: r.verdict, findings: r.findings, note: r.note, stale: false });
    });
  }

  /** Правка поля устаревает прежний результат: замечание относилось к другому тексту. */
  function markStale() {
    setState((prev) => (prev.verdict === null || prev.stale ? prev : { ...prev, stale: true }));
  }

  return { ...state, error, cached, pending, run, markStale, available: Boolean(productId) };
}

export type AiCheckController = ReturnType<typeof useAiCheck>;

export function AiCheckPanel({ ai }: { ai: AiCheckController }) {
  const t = useTranslations("cabinetProducts");
  const tf = useTranslations("products");
  const counts = useMemo(() => {
    const block = ai.findings.filter((f) => f.severity === "block").length;
    const review = ai.findings.filter((f) => f.severity === "review").length;
    return { block, review, note: ai.findings.length - block - review };
  }, [ai.findings]);

  return (
    <section className="rounded-[22px] border border-hairline bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{t("ai.title")}</h2>
        {ai.verdict ? <VerdictPill verdict={ai.verdict} stale={ai.stale} /> : null}
      </div>
      {/* «Подсказка, а не гарантия соответствия» — дословно ТЗ, раздел 28. */}
      <p className="text-[12px] text-muted">{t("ai.hint")}</p>

      {ai.verdict && ai.findings.length > 0 ? (
        <ul className="space-y-2">
          {ai.findings.map((f, i) => (
            <li key={`${f.field}-${i}`} className="border-t border-hairline pt-2 text-[13px]">
              <span className="text-[11px] uppercase tracking-[0.14em] text-muted">
                {f.field === "general" ? t("ai.field.general") : tf(`aiField.${f.field}`)}
              </span>
              <span className={`block ${SEVERITY_CLASS[f.severity]}`}>
                {f.message || t(`ai.blockedNoWords`)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {ai.verdict && ai.findings.length === 0 ? (
        <p className="text-[13px]">{t(`ai.none.${ai.verdict === "UNCHECKED" ? "unchecked" : "clean"}`)}</p>
      ) : null}

      {ai.verdict && ai.findings.length > 0 ? (
        <p className="text-[12px] text-muted">
          {t("ai.counts", { block: counts.block, review: counts.review, note: counts.note })}
        </p>
      ) : null}

      <button type="button" onClick={ai.run} disabled={ai.pending || !ai.available} className={ADMIN_BUTTON_SECONDARY}>
        {ai.pending ? t("ai.checking") : ai.verdict ? t("ai.again") : t("ai.check")}
      </button>
      {/* Кнопка не гаснет молча (правило BG): у каждого состояния свои слова. */}
      {!ai.available ? <p className="text-[12px] text-muted">{t("ai.needDraft")}</p> : null}
      {/* Негодный кадр проверку текста не роняет, но молчать об этом нельзя. */}
      {ai.note === "photo_unreadable" ? <p className="text-[12px] text-muted">{t("ai.photoUnreadable")}</p> : null}
      {ai.cached && !ai.pending ? <p className="text-[12px] text-muted">{t("ai.cached")}</p> : null}
      {ai.error ? <p className="text-[13px] text-red-500">{t(`error.${ai.error}`)}</p> : null}
    </section>
  );
}

export function VerdictPill({ verdict, stale }: { verdict: AiVerdict; stale?: boolean }) {
  const t = useTranslations("cabinetProducts");
  const tone =
    verdict === "BLOCK"
      ? "border-red-500 text-red-500"
      : verdict === "PASS"
        ? "border-emerald-500 text-emerald-600"
        : "border-amber-500 text-amber-600";
  return (
    <span className="inline-flex items-center gap-2">
      <span className={`inline-flex items-center rounded-full border px-3 py-1 text-[12px] ${tone}`}>
        {t(`ai.verdict.${verdict}`)}
      </span>
      {stale ? <span className="text-[11px] text-muted">{t("ai.stale")}</span> : null}
    </span>
  );
}
