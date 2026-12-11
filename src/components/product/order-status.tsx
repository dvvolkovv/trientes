"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

/**
 * Слежение за состоянием заказа на его странице (слайс FU, задание § 2.6).
 *
 * Долгий опрос службы делает **сервер**, и один на счёт на весь сервер (замок в
 * Redis), сколько бы вкладок ни смотрело. Браузер просто держит один запрос и
 * спрашивает заново, когда тот вернулся; конечный статус останавливает слежение
 * совсем — платить дальше нечем, и греть чужую службу незачем.
 *
 * Молчит, пока вкладка не видна: приём биения дела (AN) и опроса чата (BP).
 */
export function OrderStatus({
  number,
  initial,
  goNow,
  payUrl,
}: {
  number: string;
  initial: string;
  /** Пришли сразу после привязки счёта — ведём на оплату без лишнего нажатия. */
  goNow: boolean;
  payUrl: string | null;
}) {
  const t = useTranslations("products.order");
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const went = useRef(false);

  useEffect(() => {
    if (goNow && payUrl && !went.current) {
      went.current = true;
      window.location.href = payUrl;
    }
  }, [goNow, payUrl]);

  useEffect(() => {
    if (status === "PAID" || status === "EXPIRED" || status === "REFUNDED") return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function ask() {
      if (!alive) return;
      if (document.visibilityState !== "visible") {
        timer = setTimeout(ask, 5_000);
        return;
      }
      try {
        const res = await fetch(`/api/shop-order/${number}?wait=1`, { cache: "no-store" });
        if (!alive) return;
        if (res.ok) {
          const body = (await res.json()) as { status?: string };
          if (body.status && body.status !== status) {
            setStatus(body.status);
            // Состояние рисует сервер: он знает и слова, и что показать рядом.
            router.refresh();
            return;
          }
        }
      } catch {
        /* молчание службы прежний статус не стирает */
      }
      timer = setTimeout(ask, 3_000);
    }

    timer = setTimeout(ask, 1_000);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [number, status, router]);

  return (
    <p className="text-[13px] text-muted" data-testid="order-watch">
      {status === "PAID" || status === "EXPIRED" || status === "REFUNDED" ? t("watchDone") : t("watch")}
    </p>
  );
}
