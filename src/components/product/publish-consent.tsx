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
  aiBlocked,
  onAiBlocked,
  signedInBatch,
  bannedGroup = false,
}: {
  companyId: string;
  productId: string;
  locale: string;
  ready: boolean;
  canSign: boolean;
  /** ИИ-проверка сказала «нельзя»: кнопка гаснет со своими словами, а не молча (BG). */
  aiBlocked?: boolean;
  /** Публикация упёрлась в запрет ИИ: показать замечания, а не одну строку отказа. */
  onAiBlocked?: () => void;
  /**
   * Согласие уже подписано — пакетом загрузки (слайс DU): версия записана паспорту при
   * создании. Второй раз одно и то же согласие не спрашиваем, но говорим, что оно есть:
   * молча отмеченная галочка читалась бы как чужая подпись.
   */
  signedInBatch?: boolean;
  /** У паспорта отмечена запрещённая группа: публикации не будет (слайс EH). */
  bannedGroup?: boolean;
}) {
  const t = useTranslations("cabinetProducts");
  const router = useRouter();
  const [consent, setConsent] = useState(Boolean(signedInBatch));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Запрещённая группа держит публикацию наглухо (слайс EH, ТЗ WPP 12.4) — и кнопка
  // гаснет **со словами**, а не молча: та же находка, что погасшая кнопка рассылки в BG.
  const blocked = !canSign
    ? "noRight"
    : bannedGroup
      ? "banned"
      : !ready
        ? "incomplete"
        : aiBlocked
          ? "ai"
          : !consent
            ? "consent"
            : null;

  function sign() {
    setError(null);
    start(async () => {
      const r = await publishProduct(companyId, productId, consent, locale);
      if (r.ok) {
        router.push(`/${locale}/cabinet/companies/${companyId}/products/${productId}`);
        router.refresh();
        return;
      }
      setError(r.reason);
      // Запрет пришёл от самой публикации: подтянем замечания в панель выше. Платного
      // вызова это не стоит — проверка только что записана, и отпечаток сойдётся.
      if (r.reason === "ai_blocked") onAiBlocked?.();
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
      {signedInBatch ? <p className="text-[12px] text-muted">{t("publish.signedInBatch")}</p> : null}
      {/* Возврата в черновик нет, и сказать это надо до нажатия, а не после. */}
      <p className="text-[12px] text-muted">{t("publish.noUndo")}</p>
      <button type="button" onClick={sign} disabled={pending || Boolean(blocked)} className={ADMIN_BUTTON}>
        {pending ? t("publish.signing") : t("publish.sign")}
      </button>
      {blocked ? <p className="text-[12px] text-muted">{t(`publish.blocked.${blocked}`)}</p> : null}
      {/* Две строки об одном не печатаем: подпись под погасшей кнопкой уже сказала,
          что проверка запрещает публикацию. */}
      {error && !(error === "ai_blocked" && blocked === "ai") ? (
        <p className="text-[13px] text-accent">{t(`error.${error}`)}</p>
      ) : null}
    </section>
  );
}
