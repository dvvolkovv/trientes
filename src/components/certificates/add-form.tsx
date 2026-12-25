"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { addCertificateByCode } from "@/app/actions/certificates";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

/** Добавить сертификат кодом в свой кабинет (слайс IU). Код подставляет ссылка из письма. */
export function AddCertificateForm({ initialCode }: { initialCode: string }) {
  const t = useTranslations("myCertificates");
  const router = useRouter();
  const [code, setCode] = useState(initialCode);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-2">
      <input
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
          setOk(false);
          setError(null);
        }}
        placeholder="TRN-XXXX-XXXX"
        autoCapitalize="characters"
        spellCheck={false}
        className="w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]"
      />
      {error ? <p className="text-[12.5px] leading-snug text-danger">{t(`error.${error}`)}</p> : null}
      {ok ? <p className="text-[12.5px] leading-snug text-up">{t("added")}</p> : null}
      <button
        type="button"
        disabled={pending || code.trim() === ""}
        onClick={() =>
          start(async () => {
            setError(null);
            const res = await addCertificateByCode(code);
            if (!res.ok) {
              setError(res.reason);
              return;
            }
            setOk(true);
            setCode("");
            router.refresh();
          })
        }
        className={ADMIN_BUTTON}
      >
        {t("add")}
      </button>
    </div>
  );
}
