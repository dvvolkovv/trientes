"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { publishProduct } from "@/app/actions/products";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

/**
 * Отметка согласия и подпись публикации (ТЗ WPP 9.1), слайс DH.
 *
 * Кнопка не гаснет молча: не взята отметка, не хватает полей, нет права — у каждого
 * состояния свои слова (правило BG «кнопка гасла без объяснения» и BI «обманка хуже
 * отказа»).
 */
export function PublishConsent({
  companyId,
  productId,
  locale,
  ready,
  canSign,
}: {
  companyId: string;
  productId: string;
  locale: string;
  ready: boolean;
  canSign: boolean;
}) {
  const t = useTranslations("cabinetProducts");
  const router = useRouter();
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const blocked = !canSign ? "noRight" : !ready ? "incomplete" : !consent ? "consent" : null;

  function sign() {
    setError(null);
    start(async () => {
      const r = await publishProduct(companyId, productId, consent);
      if (r.ok) {
        router.push(`/${locale}/cabinet/companies/${companyId}/products/${productId}`);
        router.refresh();
        return;
      }
      setError(r.reason);
    });
  }

  return (
    <section className="rounded-[22px] border border-hairline bg-card p-4 space-y-3">
      <label className="flex items-start gap-3 text-[13px]">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="mt-1 h-5 w-5 shrink-0"
        />
        <span>{t("publish.consent")}</span>
      </label>
      {/* Возврата в черновик нет, и сказать это надо до нажатия, а не после. */}
      <p className="text-[12px] text-muted">{t("publish.noUndo")}</p>
      <button type="button" onClick={sign} disabled={pending || Boolean(blocked)} className={ADMIN_BUTTON}>
        {pending ? t("publish.signing") : t("publish.sign")}
      </button>
      {blocked ? <p className="text-[12px] text-muted">{t(`publish.blocked.${blocked}`)}</p> : null}
      {error ? <p className="text-[13px] text-accent">{t(`error.${error}`)}</p> : null}
    </section>
  );
}
