"use client";

/**
 * Жизненный цикл паспорта в кабинете (ТЗ WPP 12.3, слайс DV): снятие с производства,
 * замена новой моделью, объявление и отмена отзыва партии.
 *
 * Показывается **хозяину** паспорта и модератору платформы (`lifecycleActor`): бесхозный
 * паспорт правит любое залистованное предприятие, и дать любому из них погасить
 * предложения всех остальных значит вручить оружие против конкурента.
 */
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";
import {
  declareRecall,
  liftRecall,
  setDiscontinued,
  setReplacement,
} from "@/app/actions/product-lifecycle";
import { RECALL_MODES, RECALL_SCOPES } from "@/lib/products/lifecycle";

type ActiveRecall = {
  id: string;
  mode: string;
  scope: string;
  batches: string | null;
  reason: string;
  instruction: string;
};

export function LifecycleTools({
  productId,
  companyId,
  discontinued,
  discontinuedNote,
  replacement,
  recall,
  actor,
}: {
  productId: string;
  /** Кабинет, из которого нажали; null — модератор платформы со страницы паспорта. */
  companyId: string | null;
  discontinued: boolean;
  discontinuedNote: string | null;
  replacement: { slug: string; name: string } | null;
  recall: ActiveRecall | null;
  /**
   * Кто смотрит. Слова вступления у хозяина и у платформы разные: модератор не
   * производитель, и фраза «вы, как производитель, владеющий этим паспортом» была бы
   * про чужое лицо (прецеденты AO и DN — отказ словами чужой стороны).
   */
  actor: "OWNER" | "MODERATOR";
}) {
  const t = useTranslations("cabinetProducts.lifecycle");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const [note, setNote] = useState(discontinuedNote ?? "");
  const [next, setNext] = useState(replacement?.slug ?? "");
  const [mode, setMode] = useState<string>("WITHDRAW");
  const [scope, setScope] = useState<string>("BATCHES");
  const [batches, setBatches] = useState("");
  const [reason, setReason] = useState("");
  const [instruction, setInstruction] = useState("");
  const [liftReason, setLiftReason] = useState("");

  const run = (fn: () => Promise<{ ok: boolean; reason?: string }>, okKey: string) =>
    start(async () => {
      setError(null);
      setDone(null);
      const res = await fn();
      if (res.ok) setDone(okKey);
      else setError(res.reason ?? "failed");
    });

  return (
    <section className="mt-8 rounded-[14px] border border-hairline p-4">
      <h2 className="text-[15px] font-semibold">{t("heading")}</h2>
      <p className="mt-1 text-[12.5px] leading-snug text-muted">
        {t(actor === "MODERATOR" ? "introModerator" : "intro")}
      </p>

      {/* Отзыв партии — единственное, что гасит торговлю, поэтому он первым. */}
      {recall ? (
        <div className="mt-4 rounded-[12px] border border-danger bg-danger/5 p-3">
          <p className="text-[13px] font-semibold text-danger">
            {recall.mode === "BLOCK" ? t("activeBlock") : t("activeWithdraw")}
          </p>
          <p className="mt-1 text-[12.5px] leading-snug">
            {recall.scope === "BATCHES" && recall.batches ? recall.batches : t("allBatches")} · {recall.reason}
          </p>
          <p className="mt-1 text-[12.5px] leading-snug text-muted">{recall.instruction}</p>
          <label className="mt-3 block text-[12px] uppercase tracking-[0.15em] text-muted" htmlFor="lift-reason">
            {t("liftReasonLabel")}
          </label>
          <textarea
            id="lift-reason"
            value={liftReason}
            onChange={(e) => setLiftReason(e.target.value)}
            rows={2}
            className="mt-1 w-full rounded-[10px] border border-hairline bg-transparent px-3 py-2 text-[16px]"
            placeholder={t("liftReasonPlaceholder")}
          />
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => liftRecall({ recallId: recall.id, companyId, reason: liftReason }), "lifted")}
            className={`${ADMIN_BUTTON} mt-2`}
          >
            {t("liftButton")}
          </button>
        </div>
      ) : (
        <details className="mt-4">
          <summary className="cursor-pointer text-[13px] font-semibold">{t("declareHeading")}</summary>
          <p className="mt-1 text-[12.5px] leading-snug text-muted">{t("declareIntro")}</p>

          <p className="mt-3 text-[12px] uppercase tracking-[0.15em] text-muted">{t("modeLabel")}</p>
          <div className="mt-1 grid grid-cols-2 gap-2">
            {RECALL_MODES.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                className={`${ADMIN_TILE_CHOICE} ${mode === m ? "border-accent" : ""}`}
              >
                <span className="text-[13px] font-semibold">{t(`mode.${m}`)}</span>
                <span className="mt-0.5 block text-[11.5px] leading-snug text-muted">{t(`modeHint.${m}`)}</span>
              </button>
            ))}
          </div>

          <p className="mt-3 text-[12px] uppercase tracking-[0.15em] text-muted">{t("scopeLabel")}</p>
          <div className="mt-1 grid grid-cols-2 gap-2">
            {RECALL_SCOPES.map((sc) => (
              <button
                key={sc}
                type="button"
                onClick={() => setScope(sc)}
                aria-pressed={scope === sc}
                className={`${ADMIN_TILE_CHOICE} ${scope === sc ? "border-accent" : ""}`}
              >
                <span className="text-[13px] font-semibold">{t(`scope.${sc}`)}</span>
              </button>
            ))}
          </div>

          {scope === "BATCHES" ? (
            <>
              <label className="mt-3 block text-[12px] uppercase tracking-[0.15em] text-muted" htmlFor="recall-batches">
                {t("batchesLabel")}
              </label>
              <input
                id="recall-batches"
                value={batches}
                onChange={(e) => setBatches(e.target.value)}
                className="mt-1 w-full rounded-[10px] border border-hairline bg-transparent px-3 py-2 text-[16px]"
                placeholder={t("batchesPlaceholder")}
              />
            </>
          ) : null}

          <label className="mt-3 block text-[12px] uppercase tracking-[0.15em] text-muted" htmlFor="recall-reason">
            {t("reasonLabel")}
          </label>
          <textarea
            id="recall-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            className="mt-1 w-full rounded-[10px] border border-hairline bg-transparent px-3 py-2 text-[16px]"
          />

          <label className="mt-3 block text-[12px] uppercase tracking-[0.15em] text-muted" htmlFor="recall-instruction">
            {t("instructionLabel")}
          </label>
          <textarea
            id="recall-instruction"
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            rows={2}
            className="mt-1 w-full rounded-[10px] border border-hairline bg-transparent px-3 py-2 text-[16px]"
            placeholder={t("instructionPlaceholder")}
          />
          <p className="mt-2 text-[12px] leading-snug text-muted">{t("declareWarning")}</p>
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(
                () => declareRecall({ productId, companyId, mode, scope, batches, reason, instruction }),
                "declared",
              )
            }
            className={`${ADMIN_BUTTON_DANGER} mt-2`}
          >
            {t("declareButton")}
          </button>
        </details>
      )}

      {/* Снятие с производства — торговлю не гасит, и это сказано строкой. */}
      <div className="mt-5 border-t border-hairline pt-4">
        <p className="text-[13px] font-semibold">{t("discontinuedHeading")}</p>
        <p className="mt-1 text-[12.5px] leading-snug text-muted">{t("discontinuedIntro")}</p>
        {discontinued ? (
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => setDiscontinued({ productId, companyId, on: false }), "discontinue_cleared")}
            className={`${ADMIN_BUTTON_SECONDARY} mt-2`}
          >
            {t("discontinuedOff")}
          </button>
        ) : (
          <>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="mt-2 w-full rounded-[10px] border border-hairline bg-transparent px-3 py-2 text-[16px]"
              placeholder={t("discontinuedNotePlaceholder")}
              aria-label={t("discontinuedNoteLabel")}
            />
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => setDiscontinued({ productId, companyId, on: true, note }), "discontinued")}
              className={`${ADMIN_BUTTON_SECONDARY} mt-2`}
            >
              {t("discontinuedOn")}
            </button>
          </>
        )}
      </div>

      {/* Замена новой моделью — не слияние: старая страница остаётся живой. */}
      <div className="mt-5 border-t border-hairline pt-4">
        <p className="text-[13px] font-semibold">{t("replacementHeading")}</p>
        <p className="mt-1 text-[12.5px] leading-snug text-muted">{t("replacementIntro")}</p>
        <input
          value={next}
          onChange={(e) => setNext(e.target.value)}
          className="mt-2 w-full rounded-[10px] border border-hairline bg-transparent px-3 py-2 text-[16px]"
          placeholder={t("replacementPlaceholder")}
          aria-label={t("replacementLabel")}
        />
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => setReplacement({ productId, companyId, replacement: next }), "replaced")}
            className={ADMIN_BUTTON_SECONDARY}
          >
            {t("replacementSave")}
          </button>
          {replacement ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => setReplacement({ productId, companyId, replacement: null }), "replacement_cleared")}
              className={ADMIN_BUTTON_SECONDARY}
            >
              {t("replacementClear")}
            </button>
          ) : null}
        </div>
      </div>

      {error ? <p className="mt-3 text-[12.5px] leading-snug text-danger">{t(`error.${error}`)}</p> : null}
      {done ? <p className="mt-3 text-[12.5px] leading-snug text-accent">{t(`done.${done}`)}</p> : null}
    </section>
  );
}
