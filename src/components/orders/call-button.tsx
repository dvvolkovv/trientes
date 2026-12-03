"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { callSpecialist } from "@/app/actions/service-orders";
import { ORDER_DETAILS_CHARS, ORDER_TITLE_CHARS, ORDER_ADDRESS_CHARS } from "@/lib/orders/rules";
import { CARD_ACTION, CARD_ACTION_PRIMARY } from "@/lib/company-card-ui";
import { CardIcon } from "@/components/company-card/icons";

const FIELD =
  "w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base";

/**
 * «Вызвать» в карточке специалиста (слайс DE, ТЗ шаг 1).
 *
 * Своей страницы вызова нет — форма раскрывается здесь же, под карточкой: лишний
 * экран между «нашёл» и «вызвал» теряет человека (дословно решение DB о первом
 * сообщении). Вход обязателен: заказ без обратного адреса некому вести.
 *
 * Живой заказ с этим мастером уже есть — кнопка ведёт в него, а не заводит
 * второй: иначе разговор заполняется карточками двух заказов, и человек не
 * разберёт, какой шаг к какому относится.
 */
export function CallSpecialistButton({
  locale,
  username,
  signedIn,
  activeOrderId,
}: {
  locale: string;
  username: string;
  signedIn: boolean;
  activeOrderId: string | null;
}) {
  const t = useTranslations("serviceOrder.call");
  const te = useTranslations("serviceOrder.err");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [address, setAddress] = useState("");
  const [when, setWhen] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!signedIn) {
    const next = encodeURIComponent(`/${locale}/pro/${username}`);
    return (
      <Link href={`/${locale}/login?next=${next}`} className={CARD_ACTION_PRIMARY}>
        <CardIcon name="user" />
        {t("signIn")}
      </Link>
    );
  }

  if (activeOrderId) {
    return (
      <Link href={`/${locale}/cabinet/orders/${activeOrderId}`} className={CARD_ACTION_PRIMARY}>
        <CardIcon name="list" />
        {t("openOrder")}
      </Link>
    );
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={CARD_ACTION_PRIMARY}>
        <CardIcon name="wrench" />
        {t("open")}
      </button>
    );
  }

  function send() {
    start(async () => {
      const res = await callSpecialist(username, { title, details, address, preferredAt: when });
      if (res.ok) router.push(`/${locale}/cabinet/orders/${res.orderId}`);
      else setErr(te(res.reason));
    });
  }

  return (
    <div className="space-y-2">
      <label className="block text-[12.5px] font-semibold text-muted" htmlFor="call-title">
        {t("titleField")}
      </label>
      <input
        id="call-title"
        value={title}
        maxLength={ORDER_TITLE_CHARS}
        onChange={(e) => {
          setTitle(e.target.value);
          setErr(null);
        }}
        placeholder={t("titlePlaceholder")}
        className={FIELD}
      />
      <label className="block text-[12.5px] font-semibold text-muted" htmlFor="call-details">
        {t("details")}
      </label>
      <textarea
        id="call-details"
        value={details}
        rows={4}
        maxLength={ORDER_DETAILS_CHARS}
        onChange={(e) => {
          setDetails(e.target.value);
          setErr(null);
        }}
        placeholder={t("detailsPlaceholder")}
        className={FIELD}
      />
      <label className="block text-[12.5px] font-semibold text-muted" htmlFor="call-address">
        {t("address")}
      </label>
      <input
        id="call-address"
        value={address}
        maxLength={ORDER_ADDRESS_CHARS}
        onChange={(e) => {
          setAddress(e.target.value);
          setErr(null);
        }}
        placeholder={t("addressPlaceholder")}
        className={FIELD}
      />
      <label className="block text-[12.5px] font-semibold text-muted" htmlFor="call-when">
        {t("when")}
      </label>
      <input
        id="call-when"
        type="date"
        value={when}
        onChange={(e) => {
          setWhen(e.target.value);
          setErr(null);
        }}
        className={FIELD}
      />
      {err && <p className="text-[12.5px] font-semibold text-down">{err}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" disabled={pending} onClick={send} className={CARD_ACTION_PRIMARY}>
          {t("send")}
        </button>
        <button type="button" disabled={pending} onClick={() => setOpen(false)} className={CARD_ACTION}>
          {t("cancel")}
        </button>
      </div>
      {/* Денег в слайсе нет, и это сказано прямо там, где человек решается. */}
      <p className="text-[12px] text-muted">{t("noMoney")}</p>
    </div>
  );
}
