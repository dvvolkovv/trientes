"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  blockCompanyOffers,
  decideCompanyOffer,
  replyToCompanyOffer,
  reportCompanyOffer,
  revokeCvFromCompany,
  shareCvWithCompany,
} from "@/app/actions/company-offers";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_TOGGLE_OFF, ADMIN_TOGGLE_ON } from "@/lib/admin-ui";
import { CARD_PANEL } from "@/lib/company-card-ui";
import { OFFER_MESSAGE_MAX, canReply, type OfferSide, type OfferStatus } from "@/lib/specialists/offers";
import type { OfferMessageRow } from "@/lib/specialists/offers-read";

/**
 * Разговор по предложению — один компонент на обе стороны (слайс GG).
 *
 * Правило «кто что может» живёт в чистом модуле (`canReply`, `canDecide`), и его
 * же читает сервер: вторая копия в браузере разошлась бы с первой (решение BF).
 * Опроса раз в N секунд тут нет намеренно — это не живой чат, а разговор о
 * работе: экран обновляет сам отправивший (починка GB).
 */
export function OfferConversation({
  offerId,
  side,
  status,
  blocked,
  cv,
  messages,
}: {
  offerId: string;
  side: OfferSide;
  status: OfferStatus;
  blocked: boolean;
  /** Что из резюме открыто предприятию прямо сейчас. */
  cv: "FULL" | "NO_CONTACTS" | null;
  messages: OfferMessageRow[];
}) {
  const t = useTranslations("companyOffers");
  const format = useFormatter();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [body, setBody] = useState("");
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState<"none" | "decline" | "report">("none");
  const [err, setErr] = useState<string | null>(null);

  const open = canReply({ status, blocked });
  const mine = side === "PERSON";

  function run(fn: () => Promise<{ ok: boolean; reason?: string }>, after?: () => void) {
    setErr(null);
    start(async () => {
      const res = await fn();
      if (res.ok) {
        after?.();
        router.refresh();
      } else {
        setErr(t(`err.${res.reason}`));
      }
    });
  }

  return (
    <div className="space-y-4">
      <section className={CARD_PANEL}>
        <div className="text-[13px] font-semibold">{t("thread.heading")}</div>
        {messages.length === 0 ? (
          <p className="mt-2 text-[13px] text-muted">{t("thread.empty")}</p>
        ) : (
          <ul className="mt-2 space-y-3">
            {messages.map((m) => (
              <li
                key={m.id}
                className="border-t border-hairline pt-3 first:border-0 first:pt-0"
              >
                <div className="num text-[12px] text-muted">
                  {m.side === "COMPANY" ? t("thread.sideCompany") : t("thread.sidePerson")}
                  {m.authorName ? ` · ${m.authorName}` : ""}
                  {" · "}
                  {format.dateTime(m.createdAt, { dateStyle: "short", timeStyle: "short" })}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-[13.5px] [overflow-wrap:anywhere]">{m.body}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Решение человека. Кнопок, которые действие всё равно отвергнет, тут нет
          (правило BI): после решения на их месте стоят слова. */}
      {mine && status === "SENT" && !blocked && (
        <section className={CARD_PANEL}>
          <div className="text-[13px] font-semibold">{t("decide.heading")}</div>
          <p className="mt-1 text-[12.5px] text-muted">{t("decide.hint")}</p>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => decideCompanyOffer(offerId, true))}
              className={`${ADMIN_BUTTON} disabled:opacity-60`}
            >
              {t("decide.accept")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => setMode(mode === "decline" ? "none" : "decline")}
              className={ADMIN_BUTTON_SECONDARY}
            >
              {t("decide.decline")}
            </button>
          </div>
          {mode === "decline" && (
            <div className="mt-3 space-y-2">
              <label className="block text-[12.5px] font-semibold" htmlFor="offer-decline">
                {t("decide.reasonLabel")}
              </label>
              <textarea
                id="offer-decline"
                value={reason}
                rows={3}
                maxLength={400}
                onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-[14px] border border-hairline bg-card px-3 py-2 text-[16px]"
              />
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  run(() => decideCompanyOffer(offerId, false, reason), () => {
                    setReason("");
                    setMode("none");
                  })
                }
                className={`${ADMIN_BUTTON_SECONDARY} disabled:opacity-60`}
              >
                {t("decide.declineConfirm")}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Резюме. Открывает и отзывает только человек; документы досье — своей
          дверью (DF), и это сказано строкой, а не умолчано. */}
      {mine && open && (
        <section className={CARD_PANEL}>
          <div className="text-[13px] font-semibold">{t("cv.heading")}</div>
          <p className="mt-1 text-[12.5px] text-muted">
            {cv ? t(`cv.open.${cv}`) : t("cv.closed")}
          </p>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => shareCvWithCompany(offerId, "FULL"))}
              className={cv === "FULL" ? ADMIN_TOGGLE_ON : ADMIN_TOGGLE_OFF}
            >
              {t("cv.sendFull")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => shareCvWithCompany(offerId, "NO_CONTACTS"))}
              className={cv === "NO_CONTACTS" ? ADMIN_TOGGLE_ON : ADMIN_TOGGLE_OFF}
            >
              {t("cv.sendNoContacts")}
            </button>
          </div>
          {cv && (
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => revokeCvFromCompany(offerId))}
              className={`${ADMIN_BUTTON_SECONDARY} mt-2 disabled:opacity-60`}
            >
              {t("cv.revoke")}
            </button>
          )}
          <p className="mt-2 text-[12px] text-muted">{t("cv.docsHint")}</p>
        </section>
      )}

      {/* Ответ. Закрытый разговор поля ввода не имеет вовсе, и сказано почему. */}
      <section className={CARD_PANEL}>
        {open ? (
          <>
            <label className="block text-[12.5px] font-semibold" htmlFor="offer-reply">
              {t("thread.replyLabel")}
            </label>
            <textarea
              id="offer-reply"
              value={body}
              rows={4}
              maxLength={OFFER_MESSAGE_MAX}
              onChange={(e) => setBody(e.target.value)}
              className="mt-2 w-full rounded-[14px] border border-hairline bg-card px-3 py-2 text-[16px]"
            />
            <p className="mt-1 text-[12px] text-muted">{t("thread.noLinks")}</p>
            <button
              type="button"
              disabled={pending || !body.trim()}
              onClick={() => run(() => replyToCompanyOffer(offerId, body), () => setBody(""))}
              className={`${ADMIN_BUTTON} mt-2 disabled:opacity-60`}
            >
              {t("thread.send")}
            </button>
          </>
        ) : (
          <p className="text-[13px] font-semibold text-muted-strong">
            {blocked
              ? mine
                ? t("thread.closedBlocked")
                : t("thread.closedBlockedCompany")
              : t("thread.closedDeclined")}
          </p>
        )}
      </section>

      {/* Защита от спама — на стороне человека: дверь закрывает он, а жалобу
          читает платформа (разбор DM: снимает предприятие не жалующийся). */}
      {mine && (
        <section className={CARD_PANEL}>
          <div className="text-[13px] font-semibold">{t("guard.heading")}</div>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => blockCompanyOffers(offerId, !blocked))}
              className={blocked ? ADMIN_TOGGLE_ON : ADMIN_TOGGLE_OFF}
            >
              {blocked ? t("guard.unblock") : t("guard.block")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => setMode(mode === "report" ? "none" : "report")}
              className={ADMIN_TOGGLE_OFF}
            >
              {t("guard.report")}
            </button>
          </div>
          {mode === "report" && (
            <div className="mt-3 space-y-2">
              <label className="block text-[12.5px] font-semibold" htmlFor="offer-report">
                {t("guard.reportLabel")}
              </label>
              <textarea
                id="offer-report"
                value={reason}
                rows={3}
                maxLength={400}
                onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-[14px] border border-hairline bg-card px-3 py-2 text-[16px]"
              />
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  run(() => reportCompanyOffer(offerId, reason), () => {
                    setReason("");
                    setMode("none");
                  })
                }
                className={`${ADMIN_BUTTON_SECONDARY} disabled:opacity-60`}
              >
                {t("guard.reportConfirm")}
              </button>
            </div>
          )}
          <p className="mt-2 text-[12px] text-muted">{t("guard.hint")}</p>
        </section>
      )}

      {err && (
        <p className="rounded-[14px] border border-down/40 bg-down/10 px-4 py-3 text-center text-[13px] font-semibold text-down">
          {err}
        </p>
      )}
    </div>
  );
}
