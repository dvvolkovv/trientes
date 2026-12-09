"use client";

/**
 * Продавцу: его цена ушла с витрины не сама и не по его паузе — производитель отозвал
 * партию (слайс DV). Кнопка не гаснет молча: сказано, **почему** торговля остановлена
 * (правило BG), и там же дверь — «проверил, отозванных партий у меня нет».
 *
 * Дверь есть только при виде «снять с продажи»: при «заблокировать» её нет вовсе, а не
 * погашена (правило BI — обманка хуже отказа).
 */
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { confirmRecallCheck } from "@/app/actions/product-lifecycle";

export function RecallSellerNotice({
  recallId,
  companyId,
  mode,
  batches,
  reason,
  instruction,
  held,
  recalledLots = [],
  canClear,
}: {
  recallId: string;
  companyId: string;
  mode: string;
  batches: string | null;
  reason: string;
  instruction: string;
  /** Держит ли отзыв именно это предложение: подтвердивший проверку уже торгует. */
  held: boolean;
  /**
   * Свои партии, которые отзыв пометил (слайс EZ). Их не надо «проверять» — они названы
   * кодом: продавец их списывает и возвращает по инструкции производителя. Поэтому вместо
   * кнопки «проверил» здесь перечень с количеством.
   */
  recalledLots?: readonly { code: string; qty: number }[];
  canClear: boolean;
}) {
  const t = useTranslations("cabinetProducts.recallNotice");
  const [pending, start] = useTransition();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  return (
    <section className="mt-6 rounded-[14px] border border-danger bg-danger/5 p-4">
      <h2 className="text-[15px] font-semibold text-danger">{t("heading")}</h2>
      <p className="mt-1 text-[12.5px] leading-snug">
        {batches ? `${t("batches")}: ${batches}` : t("allBatches")} · {reason}
      </p>
      <p className="mt-1 text-[12.5px] leading-snug text-muted">{instruction}</p>
      <p className="mt-2 text-[12.5px] leading-snug">
        {held
          ? mode === "BLOCK"
            ? t("heldBlock")
            : t("heldWithdraw")
          : recalledLots.length > 0
            ? t("lotsHeld")
            : t("cleared")}
      </p>
      {recalledLots.length > 0 ? (
        <ul className="mt-2 space-y-1 text-[12.5px] leading-snug">
          {recalledLots.map((lot) => (
            <li key={lot.code} className="break-all">
              <span className="font-semibold">{lot.code}</span>
              <span className="text-muted"> · {t("lotQty", { qty: lot.qty })}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {held && canClear ? (
        <>
          <p className="mt-2 text-[12px] leading-snug text-muted">{t("checkHint")}</p>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="mt-2 w-full rounded-[10px] border border-hairline bg-transparent px-3 py-2 text-[16px]"
            placeholder={t("notePlaceholder")}
            aria-label={t("noteLabel")}
          />
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                setError(null);
                const res = await confirmRecallCheck({ recallId, companyId, note });
                if (res.ok) setDone(true);
                else setError(res.reason);
              })
            }
            className={`${ADMIN_BUTTON_SECONDARY} mt-2`}
          >
            {t("checkButton")}
          </button>
        </>
      ) : null}
      {error ? <p className="mt-2 text-[12.5px] leading-snug text-danger">{t(`error.${error}`)}</p> : null}
      {done ? <p className="mt-2 text-[12.5px] leading-snug text-accent">{t("checkDone")}</p> : null}
    </section>
  );
}
