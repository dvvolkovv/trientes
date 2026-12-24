"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { returnPathWithFav, type PendingFav } from "@/lib/favorites/pending";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { LineIcon } from "@/components/icons/line-icon";

/**
 * Мягкая стена: гостю, нажавшему «в избранное», объясняем, зачем нужен
 * аккаунт, и обещаем вернуть его на ту же страницу с уже отмеченным. Отдельной
 * стены на входе нет — регистрация просится тогда, когда она нужна (прототип
 * пути гостя 24.12, экран 2). Лист — порталом в `body`: звёздочка живёт внутри
 * строк таблицы и ссылок, и вложенная разметка унаследовала бы их клики.
 */
export function SoftWallSheet({
  open,
  onClose,
  locale,
  fav,
}: {
  open: boolean;
  onClose: () => void;
  locale: string;
  fav: PendingFav;
}) {
  const t = useTranslations("softWall");
  const [back, setBack] = useState<string | null>(null);

  // Адрес возврата считает браузер в момент открытия: страница могла сменить
  // параметры после отрисовки, а сервер их не знает.
  useEffect(() => {
    if (!open) return;
    setBack(returnPathWithFav(window.location.pathname, window.location.search, fav));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, fav.kind, fav.id, onClose]);

  if (!open || !back) return null;
  const next = encodeURIComponent(back);

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 md:items-center"
      onClick={(e) => {
        // События портала всплывают по дереву React, а не DOM: звёздочка стоит
        // внутри ссылки строки, и без остановки нажатие в листе уводило бы на
        // страницу монеты.
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="soft-wall-title"
        className="w-full max-w-[440px] rounded-t-[20px] border border-hairline bg-card p-5 pb-[calc(20px+env(safe-area-inset-bottom))] md:rounded-[20px] md:pb-5"
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-hairline md:hidden" aria-hidden />
        <div className="flex items-start gap-3">
          <span className="mt-0.5 text-accent">
            <LineIcon name="star" className="h-6 w-6 shrink-0" />
          </span>
          <div className="min-w-0">
            <h2 id="soft-wall-title" className="text-[19px] font-bold leading-tight">
              {t("title")}
            </h2>
            <p className="mt-1.5 text-sm text-muted">{t("body")}</p>
          </div>
        </div>
        <div className="mt-5 flex flex-col gap-2">
          <Link href={`/${locale}/register?next=${next}`} className={ADMIN_BUTTON}>
            {t("register")}
          </Link>
          <Link href={`/${locale}/login?next=${next}`} className={ADMIN_BUTTON_SECONDARY}>
            {t("signIn")}
          </Link>
          <button type="button" onClick={onClose} className="h-11 text-sm text-muted hover:text-foreground">
            {t("notNow")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
