"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { runPayFlow } from "@/components/product/pay-flow";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

/**
 * Оплата записи из кабинета (слайс FZ).
 *
 * Нужна затем, что счёт берёт **браузер** (путь FU): человек записался, закрыл окно
 * оплаты, вернулся через день — место за ним, а счёта нет. Кнопка берёт новый черновик к
 * тому же заказу (`classBookingId @unique` — живой заказ у записи один).
 */
export function PayBooking({ bookingId, locale, label }: { bookingId: string; locale: string; label: string }) {
  const t = useTranslations("products.buyNow");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="mt-2">
      <button
        type="button"
        className={ADMIN_BUTTON}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const res = await runPayFlow({ bookingId });
            if (!res.ok) {
              setError(t(res.key, res.values));
              return;
            }
            router.push(`/${locale}/order/${res.number}?go=1`);
          })
        }
      >
        {pending ? t("busy") : label}
      </button>
      {error ? <p className="mt-1 text-[12px] text-down">{error}</p> : null}
    </div>
  );
}
