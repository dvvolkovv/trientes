"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { sendCompanyOffer } from "@/app/actions/company-offers";
import { ADMIN_BUTTON, ADMIN_TOGGLE_OFF, ADMIN_TOGGLE_ON } from "@/lib/admin-ui";
import { OFFER_KINDS, OFFER_MESSAGE_MAX } from "@/lib/specialists/offers";

/**
 * Предложение специалисту из кабинета предприятия (слайс GG).
 *
 * Вид выбирается плитками, направление — списком своих же направлений человека:
 * предприятие пишет не «вообще», а о деле. Ссылок в тексте нет (правило BG), и
 * это сказано строкой под полем, а не спрятано в отказе.
 */
export function SendOfferForm({
  companyId,
  userId,
  services,
  offerBase,
}: {
  companyId: string;
  userId: string;
  services: { id: string; title: string }[];
  /**
   * Начало адреса разговора: после отправки открываем его сразу. Строкой, а не
   * функцией — свойство клиентского компонента обязано быть данными (Next 16
   * запрещает передачу функций, поймано живым прогоном; тот же дефект нашла
   * выгрузка 29.11 у формы финтеха).
   */
  offerBase: string;
}) {
  const t = useTranslations("companyOffers");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<string>("JOB");
  const [serviceId, setServiceId] = useState<string>("");
  const [message, setMessage] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`${ADMIN_TOGGLE_OFF} mt-2`}>
        {t("send.open")}
      </button>
    );
  }

  return (
    <div className="mt-3 space-y-3 rounded-[14px] border border-hairline bg-card-alt p-3">
      <div>
        <div className="text-[12.5px] font-semibold">{t("send.kind")}</div>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {OFFER_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
              className={kind === k ? ADMIN_TOGGLE_ON : ADMIN_TOGGLE_OFF}
            >
              {t(`kind.${k}`)}
            </button>
          ))}
        </div>
      </div>

      {services.length > 0 && (
        <div>
          <label className="block text-[12.5px] font-semibold" htmlFor="offer-service">
            {t("send.service")}
          </label>
          <select
            id="offer-service"
            value={serviceId}
            onChange={(e) => setServiceId(e.target.value)}
            className="mt-2 min-h-12 w-full rounded-[14px] border border-hairline bg-card px-3 text-[16px]"
          >
            <option value="">{t("send.serviceAny")}</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <label className="block text-[12.5px] font-semibold" htmlFor="offer-message">
          {t("send.message")}
        </label>
        <textarea
          id="offer-message"
          value={message}
          rows={4}
          maxLength={OFFER_MESSAGE_MAX}
          onChange={(e) => setMessage(e.target.value)}
          className="mt-2 w-full rounded-[14px] border border-hairline bg-card px-3 py-2 text-[16px]"
        />
        <p className="mt-1 text-[12px] text-muted">{t("thread.noLinks")}</p>
      </div>

      {err && (
        <p className="rounded-[14px] border border-down/40 bg-down/10 px-4 py-3 text-center text-[13px] font-semibold text-down">
          {err}
        </p>
      )}

      <button
        type="button"
        disabled={pending || !message.trim()}
        onClick={() => {
          setErr(null);
          start(async () => {
            const res = await sendCompanyOffer({ companyId, userId, kind, serviceId, message });
            if (res.ok) router.push(`${offerBase}/${res.id}`);
            else setErr(t(`err.${res.reason}`));
          });
        }}
        className={`${ADMIN_BUTTON} disabled:opacity-60`}
      >
        {t("send.submit")}
      </button>
    </div>
  );
}
