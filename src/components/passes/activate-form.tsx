"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { activatePass } from "@/app/actions/passes";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

/**
 * Ввод кода активации (слайс DJ). Поле одно: приставку `TRN`, дефисы, пробелы и регистр
 * человеку прощает `normalizeActivationCode` — отказ из-за формы набора был бы нашей
 * виной. А вот похожие знаки не подменяются: догадка могла бы отдать чужой абонемент.
 *
 * Поле моноширинное и крупное: код диктуют голосом и набирают пальцем на телефоне.
 */
export function ActivateForm({ locale, initialCode }: { locale: string; initialCode?: string }) {
  const t = useTranslations("passes.activate");
  const router = useRouter();
  const [code, setCode] = useState(initialCode ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-3">
      <label className="block space-y-1">
        <span className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("label")}</span>
        <input
          className="num w-full rounded-md border border-hairline bg-card px-3 py-3 text-center text-[18px] tracking-[0.18em]"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="TRN-XXXX-XXXX"
          autoComplete="off"
          spellCheck={false}
          inputMode="text"
        />
      </label>
      <button
        type="button"
        className={ADMIN_BUTTON}
        disabled={pending || code.trim().length === 0}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await activatePass(code);
            if (r.ok) {
              router.push(`/${locale}/cabinet/passes/${r.passId}`);
              return;
            }
            setError(r.reason);
          })
        }
      >
        {pending ? t("sending") : t("submit")}
      </button>
      {error ? <p className="text-[13px] font-semibold text-down">{t(`error.${error}`)}</p> : null}
      <p className="text-[12px] text-muted">{t("hint")}</p>
    </div>
  );
}
