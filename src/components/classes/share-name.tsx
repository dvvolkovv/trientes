"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { setBookingNameSharing } from "@/app/actions/classes";
import { CARD_ACTION } from "@/lib/company-card-ui";

/**
 * «Преподаватель видит ваше имя» — переключатель согласия у своей записи (слайс FL).
 *
 * Согласие читается на момент показа, поэтому отзыв действует тем же запросом (правило
 * FJ). Нет имени в профиле — переключателя нет вовсе, вместо него строка со ссылкой:
 * согласие показать то, чего нет, ничего не даёт (правило BI).
 */
export function ShareName({
  bookingId,
  shared,
  hasName,
  locale,
}: {
  bookingId: string;
  shared: boolean;
  hasName: boolean;
  locale: string;
}) {
  const t = useTranslations("classes.shareName");
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!hasName) {
    return (
      <p className="mt-2 text-[12.5px] text-muted">
        {t("noName")}{" "}
        <Link href={`/${locale}/cabinet/profile`} className="text-accent">
          {t("noNameLink")}
        </Link>
      </p>
    );
  }

  function toggle() {
    start(async () => {
      const res = await setBookingNameSharing(bookingId, !shared);
      if (res.ok) {
        setErr(null);
        router.refresh();
      } else {
        setErr(t(`err.${res.reason}`));
      }
    });
  }

  return (
    <div className="mt-2">
      <p className="text-[12.5px] text-muted">{shared ? t("on") : t("off")}</p>
      <button type="button" disabled={pending} onClick={toggle} className={`${CARD_ACTION} mt-2`}>
        {shared ? t("hide") : t("show")}
      </button>
      {err ? <p className="mt-1 text-[12px] font-semibold text-down">{err}</p> : null}
    </div>
  );
}
