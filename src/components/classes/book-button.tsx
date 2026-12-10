"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { bookClassSlot } from "@/app/actions/classes";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * «Записаться» у строки расписания.
 *
 * Денег тут нет и не обещано: запись занимает место, а платит человек у продавца (та же
 * честная строка, что в кассе CK и в заказе услуги DE). После записи ведём на билет —
 * его и показывают на входе.
 *
 * Есть годный абонемент — рядом встаёт **вторая кнопка** «записаться по абонементу»
 * (слайс DJ, ТЗ 11 «оплачивает или списывает с абонемента»): два разных действия двумя
 * кнопками, а не выпадающий список при одной — иначе непонятно, спишется ли посещение.
 * Посещение списывается **при записи**: место занято, и покрыть его обязан абонемент;
 * отмена записи его возвращает.
 */
export function BookSlotButton({
  slotId,
  locale,
  disabledReason,
  passes = [],
  canShareName = false,
}: {
  slotId: string;
  locale: string;
  /** Правило одно (`bookingAllowed`), и считает его сервер: кнопка только показывает. */
  disabledReason?: string | null;
  passes?: { id: string; label: string }[];
  /**
   * Есть ли имя в профиле (слайс FL). Нет — галочки согласия нет вовсе: согласие
   * показать то, чего нет, ничего не даёт (правило BI).
   */
  canShareName?: boolean;
}) {
  const t = useTranslations("classes");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [passId, setPassId] = useState(passes[0]?.id ?? "");
  const [shareName, setShareName] = useState(false);
  const [pending, start] = useTransition();

  if (disabledReason) {
    return <p className="text-[12px] text-muted">{t(`book.blocked.${disabledReason}`)}</p>;
  }

  const book = (usePass: boolean) =>
    start(async () => {
      setError(null);
      const r = await bookClassSlot({ slotId, passId: usePass ? passId : null, shareName });
      if (r.ok) {
        router.push(`/${locale}/ticket/${r.ticket}`);
        return;
      }
      setError(r.reason);
    });

  return (
    <div className="space-y-2">
      {/* Согласие показать преподавателю имя (слайс FL). Умолчание — нет: это opt-in, и
          отозвать его человек может всегда у своей записи в кабинете. */}
      {canShareName ? (
        <label className="flex items-start gap-2 text-[12.5px] text-muted">
          <input
            type="checkbox"
            checked={shareName}
            onChange={(e) => setShareName(e.target.checked)}
            className="mt-[3px] h-4 w-4"
          />
          <span>{t("book.shareName")}</span>
        </label>
      ) : null}
      <button type="button" className={ADMIN_BUTTON} disabled={pending} onClick={() => book(false)}>
        {pending ? t("book.sending") : t("book.action")}
      </button>

      {passes.length > 0 ? (
        <div className="space-y-2">
          {passes.length > 1 ? (
            <select
              className="w-full rounded-md border border-hairline bg-card px-3 py-2 text-sm"
              value={passId}
              onChange={(e) => setPassId(e.target.value)}
            >
              {passes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          ) : null}
          <button
            type="button"
            className={ADMIN_BUTTON_SECONDARY}
            disabled={pending || !passId}
            onClick={() => book(true)}
          >
            {pending ? t("book.sending") : t("book.withPass", { pass: passes.find((p) => p.id === passId)?.label ?? "" })}
          </button>
        </div>
      ) : null}

      {error ? <p className="text-[12px] text-down">{t(`book.error.${error}`)}</p> : null}
    </div>
  );
}
