"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import {
  answerQuestion,
  askQuestion,
  deleteQuestion,
  hideQuestion,
  hideReview,
  replyToReview,
  reportReview,
  unhideReview,
} from "@/app/actions/reviews";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

/**
 * Мелкие действия блока «Отзывы и вопросы»: ответ магазина, жалоба продавца, скрытие
 * модератором, вопрос покупателя, ответ участника.
 *
 * Все они раскрывают поле **на месте**, а не ведут на второй экран: на телефоне ещё
 * один экран ради одной строки — это потеря места в разговоре (решение BT о втором
 * нажатии вместо диалога).
 */
const BOX = "w-full rounded-md border border-hairline bg-background p-3 text-base";

function useRun() {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  return { pending, error, setError, done, setDone, start };
}

export function ReplyToReview({ reviewId, companyName }: { reviewId: string; companyName: string }) {
  const t = useTranslations("products.reviews");
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const { pending, error, setError, done, setDone, start } = useRun();
  if (done) return <p className="text-sm text-accent mt-2">{t("replySaved")}</p>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`${ADMIN_BUTTON} mt-2`}>
        {t("replyOpen", { company: companyName })}
      </button>
    );
  }
  return (
    <div className="mt-2">
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        maxLength={2000}
        aria-label={t("replyLabel")}
        placeholder={t("replyPlaceholder")}
        className={BOX}
      />
      <div className="flex gap-2 mt-2">
        <button
          type="button"
          disabled={pending}
          className={ADMIN_BUTTON}
          onClick={() =>
            start(async () => {
              const res = await replyToReview(reviewId, body);
              if (res.ok) setDone(true);
              else setError(res.reason === "body_required" ? t("errors.body_required") : t("errors.failed"));
            })
          }
        >
          {t("replySend")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={`${ADMIN_BUTTON} border-hairline`}>
          {t("cancel")}
        </button>
      </div>
      {error ? <p className="text-sm text-red-500 mt-2">{error}</p> : null}
    </div>
  );
}

export function ReportReview({ reviewId }: { reviewId: string }) {
  const t = useTranslations("products.reviews");
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const { pending, error, setError, done, setDone, start } = useRun();
  if (done) return <p className="text-sm text-muted mt-2">{t("reportSent")}</p>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs text-muted underline mt-2">
        {t("reportOpen")}
      </button>
    );
  }
  return (
    <div className="mt-2">
      <p className="text-xs text-muted mb-1">{t("reportHint")}</p>
      <textarea
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        rows={2}
        maxLength={500}
        aria-label={t("reportLabel")}
        placeholder={t("reportPlaceholder")}
        className={BOX}
      />
      <div className="flex gap-2 mt-2">
        <button
          type="button"
          disabled={pending}
          className={ADMIN_BUTTON}
          onClick={() =>
            start(async () => {
              const res = await reportReview(reviewId, reason);
              if (res.ok) setDone(true);
              else
                setError(
                  res.reason === "reason_too_short"
                    ? t("errors.reason_too_short")
                    : res.reason === "already_reported"
                      ? t("errors.already_reported")
                      : t("errors.failed"),
                );
            })
          }
        >
          {t("reportSend")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={`${ADMIN_BUTTON} border-hairline`}>
          {t("cancel")}
        </button>
      </div>
      {error ? <p className="text-sm text-red-500 mt-2">{error}</p> : null}
    </div>
  );
}

/** Скрытие и возврат — только у сотрудника платформы (§ 2.6). */
export function ModerateReview({ reviewId, hidden }: { reviewId: string; hidden: boolean }) {
  const t = useTranslations("products.reviews");
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const { pending, error, setError, done, setDone, start } = useRun();
  if (done) return <p className="text-sm text-muted mt-2">{t("moderated")}</p>;
  if (hidden) {
    return (
      <button
        type="button"
        disabled={pending}
        className={`${ADMIN_BUTTON} mt-2 border-hairline`}
        onClick={() =>
          start(async () => {
            const res = await unhideReview(reviewId);
            if (res.ok) setDone(true);
            else setError(t("errors.failed"));
          })
        }
      >
        {t("unhide")}
      </button>
    );
  }
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs text-muted underline mt-2">
        {t("hideOpen")}
      </button>
    );
  }
  return (
    <div className="mt-2">
      <textarea
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        rows={2}
        maxLength={500}
        aria-label={t("hideLabel")}
        placeholder={t("hidePlaceholder")}
        className={BOX}
      />
      <div className="flex gap-2 mt-2">
        <button
          type="button"
          disabled={pending}
          className={ADMIN_BUTTON}
          onClick={() =>
            start(async () => {
              const res = await hideReview(reviewId, reason);
              if (res.ok) setDone(true);
              else setError(res.reason === "reason_too_short" ? t("errors.reason_too_short") : t("errors.failed"));
            })
          }
        >
          {t("hideSend")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={`${ADMIN_BUTTON} border-hairline`}>
          {t("cancel")}
        </button>
      </div>
      {error ? <p className="text-sm text-red-500 mt-2">{error}</p> : null}
    </div>
  );
}

export function AskQuestion({ productId }: { productId: string }) {
  const t = useTranslations("products.questions");
  const [body, setBody] = useState("");
  const { pending, error, setError, done, setDone, start } = useRun();
  if (done) return <p className="text-sm text-accent">{t("sent")}</p>;
  return (
    <div className="rounded-lg border border-hairline bg-card p-4">
      <p className="text-sm font-semibold mb-2">{t("formTitle")}</p>
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        maxLength={1000}
        placeholder={t("placeholder")}
        className={BOX}
      />
      <button
        type="button"
        disabled={pending}
        className={`${ADMIN_BUTTON} mt-2`}
        onClick={() =>
          start(async () => {
            const res = await askQuestion({ productId, body });
            if (res.ok) setDone(true);
            else
              setError(
                res.reason === "body_required"
                  ? t("errors.body_required")
                  : res.reason === "daily_limit"
                    ? t("errors.daily_limit")
                    : res.reason === "body_too_long"
                      ? t("errors.body_too_long")
                      : t("errors.failed"),
              );
          })
        }
      >
        {t("send")}
      </button>
      {error ? <p className="text-sm text-red-500 mt-2">{error}</p> : null}
    </div>
  );
}

export function AnswerQuestion({
  questionId,
  companies,
}: {
  questionId: string;
  companies: readonly { id: string; displayName: string }[];
}) {
  const t = useTranslations("products.questions");
  const [open, setOpen] = useState(false);
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "");
  const [body, setBody] = useState("");
  const { pending, error, setError, done, setDone, start } = useRun();
  if (done) return <p className="text-sm text-accent mt-2">{t("answerSaved")}</p>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`${ADMIN_BUTTON} mt-2`}>
        {t("answerOpen")}
      </button>
    );
  }
  return (
    <div className="mt-2">
      {companies.length > 1 ? (
        <select
          value={companyId}
          onChange={(e) => setCompanyId(e.target.value)}
          className="w-full h-12 rounded-md border border-hairline bg-background px-3 mb-2"
        >
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.displayName}
            </option>
          ))}
        </select>
      ) : null}
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        maxLength={2000}
        aria-label={t("answerLabel")}
        placeholder={t("answerPlaceholder")}
        className={BOX}
      />
      <div className="flex gap-2 mt-2">
        <button
          type="button"
          disabled={pending}
          className={ADMIN_BUTTON}
          onClick={() =>
            start(async () => {
              const res = await answerQuestion({ questionId, companyId, body });
              if (res.ok) setDone(true);
              else setError(res.reason === "body_required" ? t("errors.body_required") : t("errors.failed"));
            })
          }
        >
          {t("answerSend")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={`${ADMIN_BUTTON} border-hairline`}>
          {t("cancel")}
        </button>
      </div>
      {error ? <p className="text-sm text-red-500 mt-2">{error}</p> : null}
    </div>
  );
}

/** Свой вопрос автор убирает, пока не ответили (правило BP). */
export function DeleteQuestion({ questionId }: { questionId: string }) {
  const t = useTranslations("products.questions");
  const { pending, error, setError, done, setDone, start } = useRun();
  if (done) return <p className="text-xs text-muted mt-2">{t("deleted")}</p>;
  return (
    <>
      <button
        type="button"
        disabled={pending}
        className="text-xs text-muted underline mt-2"
        onClick={() =>
          start(async () => {
            const res = await deleteQuestion(questionId);
            if (res.ok) setDone(true);
            else setError(res.reason === "already_answered" ? t("errors.already_answered") : t("errors.failed"));
          })
        }
      >
        {t("deleteMine")}
      </button>
      {error ? <p className="text-sm text-red-500 mt-1">{error}</p> : null}
    </>
  );
}

/** Скрытие вопроса модератором. */
export function ModerateQuestion({ questionId }: { questionId: string }) {
  const t = useTranslations("products.questions");
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  const { pending, error, setError, done, setDone, start } = useRun();
  if (done) return <p className="text-xs text-muted mt-2">{t("hidden")}</p>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs text-muted underline mt-2">
        {t("hideOpen")}
      </button>
    );
  }
  return (
    <div className="mt-2">
      <textarea
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        rows={2}
        maxLength={500}
        aria-label={t("hideLabel")}
        placeholder={t("hidePlaceholder")}
        className={BOX}
      />
      <div className="flex gap-2 mt-2">
        <button
          type="button"
          disabled={pending}
          className={ADMIN_BUTTON}
          onClick={() =>
            start(async () => {
              const res = await hideQuestion(questionId, reason);
              if (res.ok) setDone(true);
              else setError(res.reason === "reason_too_short" ? t("errors.reason_too_short") : t("errors.failed"));
            })
          }
        >
          {t("hideSend")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={`${ADMIN_BUTTON} border-hairline`}>
          {t("cancel")}
        </button>
      </div>
      {error ? <p className="text-sm text-red-500 mt-2">{error}</p> : null}
    </div>
  );
}
