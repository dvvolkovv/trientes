"use client";

/**
 * Две кнопки раздела «Ваши данные» (слайс FG): скачать выгрузку и удалить запись.
 *
 * Удаление — второе нажатие той же кнопки (приём BT), а не окно подтверждения: на
 * телефоне окно это ещё один экран ради одного слова. Препятствия считает сервер и
 * передаёт готовыми строками: кнопка, которую действие всё равно отвергнет, хуже её
 * отсутствия (правило BI).
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { deleteMyAccount } from "@/app/actions/my-account";

const BTN =
  "flex h-12 w-full items-center justify-center rounded-[14px] border border-hairline bg-card-alt px-4 text-sm font-semibold transition-colors hover:border-accent/60 disabled:opacity-40 sm:w-fit sm:px-8";
const DANGER =
  "flex h-12 w-full items-center justify-center rounded-[14px] border border-red-500/40 bg-card-alt px-4 text-sm font-semibold text-red-500 transition-colors hover:border-red-500 disabled:opacity-40 sm:w-fit sm:px-8";

export function DownloadMyDataButton() {
  const t = useTranslations("cabinet.data");
  return (
    <a className={BTN} href="/api/my-data/export" download>
      {t("download")}
    </a>
  );
}

export function DeleteAccountButton({
  locale,
  blocked,
  staleLogin,
}: {
  locale: string;
  blocked: boolean;
  staleLogin: boolean;
}) {
  const t = useTranslations("cabinet.data");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Препятствие старше свежести входа: пока оно есть, удалить нельзя никаким входом, и
  // просить человека подтвердить личность значило бы звать его к двери, которая всё равно
  // не откроется (правило BI). Живой прогон показал это у владельца предприятия.
  if (staleLogin && !blocked) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-[13px] text-muted">{t("staleLogin")}</p>
        <a
          className={BTN}
          href={`/${locale}/cabinet/reauth?next=${encodeURIComponent(`/${locale}/cabinet/profile#data`)}`}
        >
          {t("confirmIdentity")}
        </a>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        disabled={pending || blocked}
        className={DANGER}
        onClick={() => {
          if (!sure) {
            setSure(true);
            return;
          }
          setError(null);
          start(async () => {
            const r = await deleteMyAccount(true);
            if (!r.ok) {
              setError(t.has(`errors.${r.reason}`) ? t(`errors.${r.reason}`) : r.reason);
              setSure(false);
              return;
            }
            // Записи больше нет, и кабинет её сеансу уже не открывается: уводим на главную.
            router.replace(`/${locale}`);
            router.refresh();
          });
        }}
      >
        {sure ? t("deleteSure") : t("delete")}
      </button>
      {error ? <p className="text-sm text-red-500">{error}</p> : null}
    </div>
  );
}
