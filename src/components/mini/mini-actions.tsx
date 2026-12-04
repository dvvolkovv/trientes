"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON } from "@/lib/admin-ui";
import { CARD_ACTION } from "@/lib/company-card-ui";
import { MINI_TERM_DAYS } from "@/lib/mini/rules";
import {
  deleteMini,
  moveMiniToProduct,
  renewMini,
  setMiniSoldOut,
} from "@/app/actions/mini";

/**
 * Действия над своим объявлением (слайс DN): продлить, отметить проданным, перенести в
 * полный паспорт, удалить.
 *
 * Правило BI соблюдено: кнопки, которой действие всё равно откажет, тут нет вовсе —
 * «перенести» рисуется только при живом предприятии с правом на паспорта, а подтверждение
 * удаления это **второе нажатие той же кнопки** (приём BT), а не отдельный диалог: на
 * телефоне диалог — ещё один экран ради одного слова.
 */
export function MiniActions({
  locale,
  miniId,
  state,
  termDays,
  companies,
}: {
  locale: string;
  miniId: string;
  state: string;
  termDays: number;
  companies: { id: string; name: string }[];
}) {
  const t = useTranslations("cabinetMini.actions");
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, start] = useTransition();

  function run(fn: () => Promise<{ ok: boolean; reason?: string }>, after?: () => void) {
    setErr(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) {
        setErr(t(`err.${res.reason ?? "upstream"}`));
        return;
      }
      if (after) after();
      else router.refresh();
    });
  }

  const live = state === "LIVE";
  const expired = state === "EXPIRED";
  const sold = state === "SOLD_OUT";
  const moved = state === "MOVED";

  return (
    <div className="space-y-3">
      {err && <p className="text-[12.5px] font-semibold text-down">{err}</p>}

      {(live || expired || sold) && (
        <div className="space-y-2">
          <span className="block text-[12px] uppercase tracking-[0.14em] text-muted">
            {t("renewTitle")}
          </span>
          <div className="flex flex-wrap gap-2">
            {MINI_TERM_DAYS.map((d) => (
              <button
                key={d}
                type="button"
                disabled={pending}
                onClick={() => run(() => renewMini(miniId, d))}
                className={`h-11 rounded-full border px-4 text-[13px] font-semibold ${
                  d === termDays ? "border-accent" : "border-hairline text-muted"
                }`}
              >
                {t("renewDays", { days: d })}
              </button>
            ))}
          </div>
        </div>
      )}

      {live && (
        <button
          type="button"
          disabled={pending}
          onClick={() => run(() => setMiniSoldOut(miniId, true))}
          className={CARD_ACTION}
        >
          {t("markSold")}
        </button>
      )}
      {sold && (
        <button
          type="button"
          disabled={pending}
          onClick={() => run(() => setMiniSoldOut(miniId, false))}
          className={CARD_ACTION}
        >
          {t("unmarkSold")}
        </button>
      )}

      {!moved && companies.length > 0 && (
        <div className="space-y-2 rounded-[14px] border border-hairline bg-bg-tint p-3">
          <p className="text-[12.5px] text-muted">{t("moveHint")}</p>
          <div className="flex flex-wrap gap-2">
            {companies.map((c) => (
              <button
                key={c.id}
                type="button"
                disabled={pending}
                onClick={() =>
                  run(
                    () => moveMiniToProduct(miniId, c.id),
                    () => router.push(`/${locale}/cabinet/companies/${c.id}/products`),
                  )
                }
                className={CARD_ACTION}
              >
                {t("moveTo", { company: c.name })}
              </button>
            ))}
          </div>
        </div>
      )}

      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (!confirmDelete) {
            setConfirmDelete(true);
            return;
          }
          run(
            () => deleteMini(miniId),
            () => router.push(`/${locale}/cabinet/mini`),
          );
        }}
        className={`${ADMIN_BUTTON} ${confirmDelete ? "border-down text-down" : ""}`}
      >
        {confirmDelete ? t("deleteConfirm") : t("delete")}
      </button>
    </div>
  );
}
