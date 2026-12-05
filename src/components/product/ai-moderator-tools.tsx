"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { suspendProduct, unsuspendProduct } from "@/app/actions/product-supervision";
import { ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * Снятие и возврат паспорта модератором (слайс DQ). Действие не новое — надзор BB, — но
 * двери к нему до сих пор не было ни одной: снять паспорт можно было только решением по
 * делу жалобы. Исход ИИ-проверки дела не заводит, значит дверь нужна здесь.
 */
export function ProductSuspendTools({ productId, suspended }: { productId: string; suspended: boolean }) {
  const t = useTranslations("products");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function act(kind: "suspend" | "restore") {
    setError(null);
    start(async () => {
      const r =
        kind === "suspend"
          ? await suspendProduct({ productId, reason })
          : await unsuspendProduct({ productId });
      if (!r.ok) {
        setError(r.reason);
        return;
      }
      setOpen(false);
      setReason("");
      router.refresh();
    });
  }

  if (suspended) {
    return (
      <div className="space-y-2">
        <button type="button" onClick={() => act("restore")} disabled={pending} className={ADMIN_BUTTON_SECONDARY}>
          {t("aiModerator.restore")}
        </button>
        {error ? <p className="text-[12px] text-red-500">{t(`aiModerator.error.${error}`)}</p> : null}
      </div>
    );
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={ADMIN_BUTTON_SECONDARY}>
        {t("aiModerator.suspendOpen")}
      </button>
    );
  }

  return (
    <div className="space-y-2">
      <label className="block space-y-1">
        <span className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("aiModerator.reasonLabel")}</span>
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={2}
          maxLength={500}
          className="w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => act("suspend")} disabled={pending} className={ADMIN_BUTTON_DANGER}>
          {pending ? t("aiModerator.working") : t("aiModerator.suspend")}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={ADMIN_BUTTON_SECONDARY}>
          {t("aiModerator.cancel")}
        </button>
      </div>
      {/* Отказ стоит у той кнопки, которую нажали (находка CL), а не внизу страницы. */}
      {error ? <p className="text-[12px] text-red-500">{t(`aiModerator.error.${error}`)}</p> : null}
    </div>
  );
}
