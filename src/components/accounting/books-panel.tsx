"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { connectTrientesBooks } from "@/app/actions/accounting";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

/**
 * Trientes Books в разделе бухгалтерии (слайс KG): подключить сервис учёта и войти в его
 * панель без второго пароля. Вход — обычная ссылка на маршрут сайта, а не кнопка формы:
 * маршрут сам опознаёт человека и уводит его в панель (переход, который можно открыть и в
 * новой вкладке).
 */
export function BooksPanel({
  companyId,
  locale,
  connectedAt,
  canConnect,
  canEnter,
  hasCurrency,
  reason,
}: {
  companyId: string;
  locale: string;
  /** Подключено — когда, словами на языке страницы; иначе null. */
  connectedAt: string | null;
  canConnect: boolean;
  canEnter: boolean;
  hasCurrency: boolean;
  /** Причина возврата из маршрута входа (`?books=`). */
  reason: string | null;
}) {
  const t = useTranslations("cabinetAccounting");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function connect() {
    setError(null);
    start(async () => {
      const res = await connectTrientesBooks({ companyId, locale });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      router.refresh();
    });
  }

  const known = ["not_connected", "service_error", "suspended"];
  const returned = reason && known.includes(reason) ? reason : null;

  return (
    <section id="books" className="mt-7 scroll-mt-20">
      <h2 className="mb-2 text-[12px] uppercase tracking-[0.2em] text-muted">{t("books.heading")}</h2>
      <p className="mb-3 text-[12.5px] leading-snug text-muted">{t("books.hint")}</p>
      <div className="rounded-[12px] border border-hairline bg-card p-3">
        {connectedAt ? (
          <>
            <p className="text-[13px] leading-snug">{t("books.connected", { when: connectedAt })}</p>
            <p className="mt-1 text-[12.5px] leading-snug text-muted">
              {hasCurrency ? t("books.syncNote") : t("books.needCurrency")}
            </p>
            {canEnter ? (
              <a href={`/api/books/panel/${companyId}?lang=${locale}`} className={`${ADMIN_BUTTON} mt-3`}>
                {t("books.open")}
              </a>
            ) : null}
          </>
        ) : canConnect ? (
          <>
            <p className="text-[12.5px] leading-snug text-muted">{t("books.offer")}</p>
            <button type="button" onClick={connect} disabled={pending} className={`${ADMIN_BUTTON} mt-3`}>
              {pending ? t("books.connecting") : t("books.connect")}
            </button>
            {error ? <p className="mt-2 text-[12.5px] leading-snug text-danger">{t(`books.error.${error}` as never)}</p> : null}
          </>
        ) : (
          <p className="text-[12.5px] leading-snug text-muted">{t("books.askOwner")}</p>
        )}
        {returned ? (
          <p className="mt-2 text-[12.5px] leading-snug text-danger">{t(`books.error.${returned}` as never)}</p>
        ) : null}
      </div>
    </section>
  );
}
