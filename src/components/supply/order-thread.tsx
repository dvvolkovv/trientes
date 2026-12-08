"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { markOrderMessagesRead, postOrderMessage } from "@/app/actions/supply-passport";
import { MESSAGE_CHARS, canPostMessage, type OrderSide, type OrderStatus } from "@/lib/supply/rules";

export type ThreadMessage = {
  id: string;
  side: OrderSide;
  authorLabel: string | null;
  body: string;
  createdAt: string;
};

/**
 * Переписка по заказу (ТЗ WPP 15.5 п. 4, слайс EW). Нитка висит на заказе: у неё есть
 * предмет, две стороны и конец, а заказ уже ограничен ровно двумя предприятиями сделки.
 *
 * У внешнего поставщика переписки нет вовсе: второй стороны не существует, писать некому,
 * и поле ввода было бы обманкой (правило BI) — поэтому вместо него строка словами.
 *
 * Прочтение помечается **по стороне**, а не по человеку (решения AO и BQ): предприятие
 * отвечает одним голосом, и первый прочитавший гасит значок смене.
 */
export function OrderThread({
  orderId,
  side,
  manage,
  status,
  hasPortal,
  unread,
  messages,
}: {
  orderId: string;
  side: OrderSide;
  manage: boolean;
  status: OrderStatus;
  hasPortal: boolean;
  unread: number;
  messages: ThreadMessage[];
}) {
  const t = useTranslations("supply");
  const router = useRouter();
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (unread > 0) void markOrderMessagesRead(orderId);
  }, [orderId, unread]);

  const canPost = manage && canPostMessage({ status, hasPortal, count: messages.length });

  return (
    <section className="mt-8 border border-hairline rounded-lg p-4">
      <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("threadHeading")}</h2>

      {messages.length === 0 ? (
        <p className="text-sm text-muted mb-3">{t("threadEmpty")}</p>
      ) : (
        <ul className="flex flex-col gap-3 mb-3">
          {messages.map((m) => (
            <li
              key={m.id}
              className={`border border-hairline rounded-md p-3 ${m.side === side ? "bg-card" : ""}`}
            >
              <div className="text-[11px] uppercase tracking-[0.14em] text-muted mb-1">
                {m.side === "BUYER" ? t("sideBuyerLabel") : t("sideSupplierLabel")}
                {m.authorLabel ? ` · ${m.authorLabel}` : ""} ·{" "}
                <span className="num">{m.createdAt.slice(0, 16).replace("T", " ")}</span>
              </div>
              <p className="text-sm whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ul>
      )}

      {!hasPortal ? (
        <p className="text-[13px] text-muted">{t("threadNoPortal")}</p>
      ) : canPost ? (
        <div className="space-y-2">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            maxLength={MESSAGE_CHARS}
            placeholder={t("threadPlaceholder")}
            className="w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm"
          />
          <button
            type="button"
            disabled={pending || body.trim().length === 0}
            onClick={() => {
              setError(null);
              start(async () => {
                const res = await postOrderMessage(orderId, body);
                if (res.ok) {
                  setBody("");
                  router.refresh();
                } else {
                  setError(res.reason);
                }
              });
            }}
            className="h-12 px-4 rounded-md bg-accent text-accent-foreground text-sm font-medium disabled:opacity-50"
          >
            {t("threadSend")}
          </button>
        </div>
      ) : (
        /* Кнопка не гаснет молча: сказано, почему писать нельзя (правило BG). */
        <p className="text-[13px] text-muted">{t(manage ? "threadClosed" : "readOnly")}</p>
      )}

      {error ? <p className="text-[13px] text-red-500 mt-2">{t(`error.${error}`)}</p> : null}
    </section>
  );
}
