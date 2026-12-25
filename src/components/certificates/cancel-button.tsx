"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { cancelCertificate } from "@/app/actions/certificates";
import { ADMIN_BUTTON_DANGER } from "@/lib/admin-ui";

/** Отмена сертификата с причиной: остаток магазин возвращает вне платформы (слайс IU). */
export function CancelCertificateButton({ companyId, certificateId }: { companyId: string; certificateId: string }) {
  const t = useTranslations("cabinetCertificates");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={ADMIN_BUTTON_DANGER}>
        {t("cancel.open")}
      </button>
    );
  }
  return (
    <div className="space-y-2">
      <label className="block space-y-1">
        <span className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-muted">{t("cancel.reason")}</span>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
        />
      </label>
      <p className="text-[11.5px] leading-snug text-muted">{t("cancel.hint")}</p>
      {error ? <p className="text-[12.5px] leading-snug text-danger">{t(`error.${error}`)}</p> : null}
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const res = await cancelCertificate(companyId, certificateId, reason);
            if (!res.ok) {
              setError(res.reason);
              return;
            }
            router.refresh();
          })
        }
        className={ADMIN_BUTTON_DANGER}
      >
        {t("cancel.confirm")}
      </button>
    </div>
  );
}
