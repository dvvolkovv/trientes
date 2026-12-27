"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { bookClassSlot } from "@/app/actions/classes";
import { runPayFlow } from "@/components/product/pay-flow";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_PILL, adminChoiceLook } from "@/lib/admin-ui";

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
 *
 * Оплата (слайс FZ) — третья кнопка, и только когда предприятие **в самом деле** умеет
 * её принять: живая ссылка приёма платежей и та же единица (CP, FU). Нет её — кнопки нет
 * вовсе, а не погашена (правило BI), и остаётся запись с оплатой на входе. Способ —
 * слово покупателя; факт платежа подтвердит тот, кто его наблюдал.
 */
export function BookSlotButton({
  slotId,
  locale,
  disabledReason,
  passes = [],
  canShareName = false,
  canPayOnline = false,
  canPayCash = true,
  priceLabel = null,
  spans = [],
}: {
  slotId: string;
  locale: string;
  /** Правило одно (`bookingAllowed`), и считает его сервер: кнопка только показывает. */
  disabledReason?: string | null;
  passes?: { id: string; label: string }[];
  /** Принимает ли предприятие онлайн-оплату этой позиции (слайс FZ). */
  canPayOnline?: boolean;
  /** Принимает ли продавец оплату на входе (слайс IY). */
  canPayCash?: boolean;
  /** Цена занятия словами — её же человек увидит на странице оплаты. */
  priceLabel?: string | null;
  /**
   * Есть ли имя в профиле (слайс FL). Нет — галочки согласия нет вовсе: согласие
   * показать то, чего нет, ничего не даёт (правило BI).
   */
  canShareName?: boolean;
  /**
   * Длины на выбор (слайс JM): сколько сеансов подряд взять одной записью. Подписи и цены
   * считает сервер — правило одно (`availableSpan`). Один вариант — выбора нет вовсе.
   */
  spans?: { n: number; label: string; priceLabel: string }[];
}) {
  const t = useTranslations("classes");
  const tPay = useTranslations("products.buyNow");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [passId, setPassId] = useState(passes[0]?.id ?? "");
  const [shareName, setShareName] = useState(false);
  const [span, setSpan] = useState(1);
  const chosen = spans.find((o) => o.n === span) ?? null;
  const price = chosen?.priceLabel ?? priceLabel;
  const [pending, start] = useTransition();

  if (disabledReason) {
    return <p className="text-[12px] text-muted">{t(`book.blocked.${disabledReason}`)}</p>;
  }

  const book = (mode: "cash" | "online" | "pass") =>
    start(async () => {
      setError(null);
      const r = await bookClassSlot({
        slotId,
        passId: mode === "pass" ? passId : null,
        shareName,
        payMethod: mode === "pass" ? null : mode === "online" ? "ONLINE" : "CASH",
        span: mode === "pass" ? 1 : span,
      });
      if (!r.ok) {
        setError(r.reason);
        return;
      }
      if (mode !== "online") {
        router.push(`/${locale}/ticket/${r.ticket}`);
        return;
      }
      // Место уже закреплено: дальше идёт оплата тем же путём, что «Купить» (FU). Счёт не
      // взялся — запись остаётся, и человек видит её в кабинете со строкой «ждём оплату»,
      // а не теряет место из-за молчания чужой службы.
      const paid = await runPayFlow({ bookingId: r.bookingId });
      if (!paid.ok) {
        // Найдено живым прогоном: сказать об отказе прямо тут нельзя — запись уже
        // прошла, сервер перерисовал строку, и вместо кнопок встало «вы записаны». То
        // есть человек остался бы без единого слова о том, что платёж не прошёл
        // (дефект класса BG). Ведём в кабинет: там место за ним, строка «ждём вашу
        // оплату» и кнопка «Оплатить сейчас».
        router.push(`/${locale}/cabinet/classes?pay=failed`);
        return;
      }
      router.push(`/${locale}/order/${paid.number}?go=1`);
    });

  return (
    <div className="space-y-2">
      {spans.length > 1 ? (
        <div>
          <span className="mb-1 block text-[12.5px] text-muted">{t("book.span.title")}</span>
          <div className="flex flex-wrap gap-2">
            {spans.map((o) => (
              <button
                key={o.n}
                type="button"
                className={`${ADMIN_PILL} ${adminChoiceLook(null, span === o.n).className}`}
                aria-pressed={span === o.n}
                onClick={() => setSpan(o.n)}
              >
                {o.label}
              </button>
            ))}
          </div>
          {chosen && span > 1 ? (
            <p className="mt-1 text-[12px] text-muted">{t("book.span.chosen", { price: chosen.priceLabel })}</p>
          ) : null}
        </div>
      ) : null}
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
      {canPayOnline ? (
        <>
          <button type="button" className={ADMIN_BUTTON} disabled={pending} onClick={() => book("online")}>
            {pending ? t("book.sending") : t("book.payOnline", { price: price ?? "" })}
          </button>
          {canPayCash ? (
            <button type="button" className={ADMIN_BUTTON_SECONDARY} disabled={pending} onClick={() => book("cash")}>
              {pending ? t("book.sending") : t("book.payCash")}
            </button>
          ) : (
            <p className="text-[12px] text-muted">{t("book.onlineOnlyHint")}</p>
          )}
        </>
      ) : !canPayCash ? (
        // Продавец принимает только онлайн, а онлайн сейчас не работает (ссылка снята):
        // кнопки нет — и это сказано словами (правила BI и BG).
        <p className="text-[12px] text-muted">{t("book.noPayMethod")}</p>
      ) : (
        <>
          <button type="button" className={ADMIN_BUTTON} disabled={pending} onClick={() => book("cash")}>
            {pending ? t("book.sending") : t("book.action")}
          </button>
          {/* Онлайн-оплаты у этого продавца нет — и это сказано словами, а не умолчано:
              молчание читалось бы как «платить не нужно» (правило BN). */}
          <p className="text-[12px] text-muted">{t("book.cashOnlyHint")}</p>
        </>
      )}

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
            onClick={() => book("pass")}
          >
            {pending ? t("book.sending") : t("book.withPass", { pass: passes.find((p) => p.id === passId)?.label ?? "" })}
          </button>
        </div>
      ) : null}

      {/* Отказ пути оплаты показываем словами службы (её код), а не «не вышло»: человек
          должен понимать, почему (правило BG). */}
      {error ? (
        <p className="text-[12px] text-down">
          {error.startsWith("pay:") ? tPay(error.slice(4)) : t(`book.error.${error}`)}
        </p>
      ) : null}
    </div>
  );
}
