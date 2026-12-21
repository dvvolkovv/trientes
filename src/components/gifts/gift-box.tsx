"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { VoiceInput } from "@/components/voice/voice-input";
import { cancelGift, giftBooking, giftPass } from "@/app/actions/gifts";
import { MAX_GIFT_MESSAGE } from "@/lib/gifts/rules";

/**
 * Один код — одна строка. Коды «почему дарить нельзя» приходят и с экрана (кнопки нет), и
 * из действия (состояние изменилось между отрисовкой и нажатием), и держать для них два
 * словаря значило бы звать одну вещь двумя именами (болезнь BQ).
 */
const BLOCKED_CODES = new Set([
  "not_booked",
  "slot_cancelled",
  "slot_started",
  "already_marked",
  "covered_by_pass",
  "not_activated",
  "used",
  "not_transferable",
]);

function reasonKey(code: string): string {
  return BLOCKED_CODES.has(code) ? `blocked.${code}` : `error.${code}`;
}

/**
 * «Подарить» у билета и абонемента (слайс HR, ТЗ «Занятия», путь клиента 4).
 *
 * Одна форма на оба вида: разница только в том, какое действие зовётся, а вопросы к человеку
 * те же — кому, с какими словами и показывать ли своё имя. Вторая такая же форма рядом
 * разошлась бы с первой (урок BX).
 */
export type GiftBoxView = {
  /** Живой подарок уже есть: тогда вместо формы — ссылка и отзыв. */
  open: { id: string; recipient: string | null; expiresAt: string } | null;
  /** Почему дарить нельзя; пусто — можно. */
  blocked: string | null;
};

export function GiftBox({
  kind,
  subjectId,
  locale,
  view,
}: {
  kind: "CLASS_BOOKING" | "PASS";
  subjectId: string;
  locale: string;
  view: GiftBoxView;
}) {
  const t = useTranslations("gift");
  const [openForm, setOpenForm] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [message, setMessage] = useState("");
  const [hideGiver, setHideGiver] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Уже подарено и ждёт получателя: ссылку показать заново нечем (в базе только sha256 —
  // правило CK), поэтому здесь только состояние и отзыв.
  if (view.open && !link) {
    return (
      <div className="space-y-2 rounded-[14px] border border-hairline bg-card-alt p-3">
        <p className="text-[12.5px] font-semibold">{t("sentTitle")}</p>
        <p className="text-[12px] text-muted">
          {view.open.recipient
            ? t("sentTo", { who: view.open.recipient, until: view.open.expiresAt })
            : t("sentLink", { until: view.open.expiresAt })}
        </p>
        <button
          type="button"
          className={ADMIN_BUTTON_DANGER}
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await cancelGift(view.open!.id);
              if (!r.ok) setError(r.reason);
            })
          }
        >
          {t("cancel")}
        </button>
        {error ? <p className="text-[12px] text-down">{t(reasonKey(error))}</p> : null}
      </div>
    );
  }

  if (link) {
    return (
      <div className="space-y-2 rounded-[14px] border border-hairline bg-card-alt p-3">
        <p className="text-[12.5px] font-semibold">{t("readyTitle")}</p>
        <p className="text-[12px] text-muted">{t("readyHint")}</p>
        <p className="num break-all rounded-[10px] bg-card px-2 py-1.5 text-[12px]">{link}</p>
        <button
          type="button"
          className={ADMIN_BUTTON_SECONDARY}
          onClick={() => {
            void navigator.clipboard?.writeText(link).then(() => setCopied(true));
          }}
        >
          {copied ? t("copied") : t("copy")}
        </button>
      </div>
    );
  }

  // Дарить нельзя — говорим почему, а кнопки нет вовсе (правила BI и BG).
  if (view.blocked) {
    return <p className="text-[12px] text-muted">{t(`blocked.${view.blocked}`)}</p>;
  }

  if (!openForm) {
    return (
      <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setOpenForm(true)}>
        {t("open")}
      </button>
    );
  }

  return (
    <div className="space-y-2 rounded-[14px] border border-hairline bg-card-alt p-3">
      <p className="text-[12.5px] font-semibold">{t("formTitle")}</p>
      <label className="block space-y-1">
        <span className="text-[11.5px] uppercase tracking-wide text-muted">{t("recipientLabel")}</span>
        <input
          value={recipient}
          onChange={(e) => setRecipient(e.target.value)}
          placeholder={t("recipientPlaceholder")}
          className="w-full rounded-[12px] border border-hairline bg-card px-3 py-2 text-[13px] outline-none focus:border-accent/60"
        />
      </label>
      <p className="text-[11.5px] text-muted">{t("recipientHint")}</p>

      <label className="block space-y-1">
        <span className="text-[11.5px] uppercase tracking-wide text-muted">{t("messageLabel")}</span>
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={3}
          maxLength={MAX_GIFT_MESSAGE}
          className="w-full rounded-[14px] border border-hairline bg-card p-3 text-[13px] outline-none focus:border-accent/60"
        />
      </label>
      <VoiceInput value={message} onChange={setMessage} disabled={pending} />

      <label className="flex items-start gap-2 text-[12.5px]">
        <input
          type="checkbox"
          checked={hideGiver}
          onChange={(e) => setHideGiver(e.target.checked)}
          className="mt-0.5 size-4 shrink-0"
        />
        <span>{t("hideGiver")}</span>
      </label>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={ADMIN_BUTTON}
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const input = { recipient, message, hideGiver };
              const r =
                kind === "CLASS_BOOKING"
                  ? await giftBooking(subjectId, input)
                  : await giftPass(subjectId, input);
              if (r.ok) setLink(`${window.location.origin}/${locale}/gift/${r.token}`);
              else setError(r.reason);
            })
          }
        >
          {pending ? t("sending") : t("send")}
        </button>
        <button type="button" className={ADMIN_BUTTON_SECONDARY} disabled={pending} onClick={() => setOpenForm(false)}>
          {t("close")}
        </button>
      </div>
      {error ? <p className="text-[12px] text-down">{t(reasonKey(error))}</p> : null}
      <p className="text-[11.5px] text-muted">{t("noAudioHint")}</p>
    </div>
  );
}
