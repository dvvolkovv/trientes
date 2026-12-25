"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { createDefaultWarehouses } from "@/app/actions/warehouses";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

/**
 * «Завести склады сами» (слайс IP). Кнопка видна только когда заводить есть что — план
 * считает сервер и передаёт сюда число; нажатие заводит ровно недостающее.
 */
export function DefaultWarehousesButton({
  companyId,
  locale,
  planned,
}: {
  companyId: string;
  locale: string;
  planned: number;
}) {
  const t = useTranslations("warehouses");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="border border-hairline rounded-lg p-4 space-y-3">
      <h2 className="text-sm font-medium">{t("defaults.heading")}</h2>
      <p className="text-[13px] text-muted">{t("defaults.hint", { count: planned })}</p>
      <button
        type="button"
        disabled={pending}
        className={ADMIN_BUTTON}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await createDefaultWarehouses(companyId, locale);
            if (!r.ok) {
              setError(t.has(`error.${r.reason}`) ? t(`error.${r.reason}`) : t("error.failed"));
              return;
            }
            setMessage(
              r.overflow > 0
                ? t("defaults.createdOverflow", { created: r.created, overflow: r.overflow })
                : t("defaults.created", { created: r.created }),
            );
            router.refresh();
          })
        }
      >
        {t("defaults.button")}
      </button>
      {message ? <p className="text-[13px] text-muted">{message}</p> : null}
      {error ? <p className="text-[13px] text-danger">{error}</p> : null}
    </div>
  );
}
