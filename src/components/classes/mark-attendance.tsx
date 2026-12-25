"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { markClassAttendance } from "@/app/actions/classes";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { OFFLINE_QUEUE_EVENT, enqueue, isNetworkFailure } from "@/lib/offline/queue";

/**
 * «Пришёл» / «Не пришёл» — две кнопки под палец, а не подчёркнутые слова (правило AN).
 * Переотметка законна: инструктор поправляет «не пришёл» на «пришёл», если человек
 * опоздал, — поэтому нажатая кнопка не гаснет, а подписана «отмечено».
 */
export function MarkAttendance({
  bookingId,
  current,
}: {
  bookingId: string;
  current: "BOOKED" | "CANCELLED" | "ATTENDED" | "NO_SHOW";
}) {
  const t = useTranslations("classes");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState<"ATTENDED" | "NO_SHOW" | null>(null);
  const [pending, start] = useTransition();

  function run(status: "ATTENDED" | "NO_SHOW") {
    setError(null);
    start(async () => {
      try {
        if (!navigator.onLine) throw new TypeError("offline");
        const r = await markClassAttendance({ bookingId, status });
        setQueued(null);
        if (r.ok) router.refresh();
        else setError(r.reason);
      } catch (e) {
        // Нет сети — отметка ложится в очередь устройства и уйдёт сама (слайс IW).
        if (!isNetworkFailure(e, navigator.onLine)) throw e;
        enqueue(window.localStorage, { id: `${bookingId}:att`, kind: "attendance", bookingId, status, at: Date.now() });
        window.dispatchEvent(new Event(OFFLINE_QUEUE_EVENT));
        setQueued(status);
      }
    });
  }

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className={ADMIN_BUTTON} disabled={pending} onClick={() => run("ATTENDED")}>
          {current === "ATTENDED" ? t("mark.attendedDone") : t("mark.attended")}
        </button>
        <button type="button" className={ADMIN_BUTTON_SECONDARY} disabled={pending} onClick={() => run("NO_SHOW")}>
          {current === "NO_SHOW" ? t("mark.noShowDone") : t("mark.noShow")}
        </button>
      </div>
      {queued ? <p className="text-[12px] text-muted">{t("mark.queuedOffline")}</p> : null}
      {error ? <p className="text-[12px] text-down">{t(`mark.error.${error}`)}</p> : null}
    </div>
  );
}
