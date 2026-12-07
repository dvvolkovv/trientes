"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AGE_COOKIE } from "@/lib/products/restrictions";
import { CARD_ACTION, CARD_ACTION_PRIMARY } from "@/lib/company-card-ui";

/**
 * Возрастная заслонка карточки (ТЗ WPP 12.4), слайс EH.
 *
 * Это **подтверждение, а не проверка**, и экран говорит это словами: даты рождения в
 * проекте нет ни одним полем, и заводить её ради заслонки нельзя — за ней стоял бы
 * документ, которого мы не видим. Так же устроены алкогольные витрины в сети.
 *
 * Cookie ставит браузер, страница читает её на сервере (она `force-dynamic`), поэтому до
 * подтверждения содержимое паспорта не отдаётся вовсе, а не прячется в вёрстке.
 */
export function AgeGate({
  threshold,
  title,
  text,
  confirm,
  leave,
  notice,
}: {
  threshold: number;
  title: string;
  text: string;
  confirm: string;
  leave: string;
  notice: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  function accept() {
    setBusy(true);
    const year = 365 * 24 * 60 * 60;
    document.cookie = `${AGE_COOKIE}=${threshold}; path=/; max-age=${year}; SameSite=Lax`;
    router.refresh();
  }

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-[460px] flex-col justify-center gap-4 px-4 py-10 text-center">
      <div className="num text-[34px] font-bold leading-none">{threshold}+</div>
      <h1 className="text-[20px] font-bold leading-tight tracking-[-0.02em]">{title}</h1>
      <p className="text-[13.5px] leading-snug text-muted-strong">{text}</p>
      <div className="flex flex-col gap-2">
        <button type="button" onClick={accept} disabled={busy} className={CARD_ACTION_PRIMARY}>
          {confirm}
        </button>
        <a href="/" className={CARD_ACTION}>
          {leave}
        </a>
      </div>
      <p className="text-[11.5px] leading-snug text-muted">{notice}</p>
    </div>
  );
}
