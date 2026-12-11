"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { blockProThread, markProThreadRead, unblockProThread } from "@/app/actions/specialist-messages";
import { type ProSide } from "@/lib/specialists/messages";
import { CARD_ACTION } from "@/lib/company-card-ui";
import type { ProAttachment } from "@/lib/specialists/chat-media";
import { ChatAttachment } from "@/components/specialist/chat-attachment";
import { ChatGeo } from "@/components/specialist/chat-geo";
import { ChatComposer } from "@/components/specialist/chat-composer";

export type ProMessageRow = {
  id: string;
  side: ProSide;
  body: string;
  deleted: boolean;
  createdAt: string;
  mine: boolean;
  /** Шаг заказа вместо текста (слайс DE): карточка документа в разговоре. */
  orderId?: string | null;
  orderEvent?: string | null;
  orderNumber?: number | null;
  /** Пометка «по занятию» (слайс FK): видят обе стороны, время — в поясе занятия. */
  slot?: { name: string; startsAt: string; timezone: string } | null;
  /** Вложения (слайс FP): фото, документ, голосовое. */
  attachments?: ProAttachment[];
  /** Точка на карте: поля сообщения, а не вложение — это не файл. */
  geo?: { lat: number; lon: number; label: string | null } | null;
};

/** Раз в 15 секунд и только пока вкладка видна — вебсокетов в проекте нет (BP). */
const POLL_MS = 15_000;

/**
 * Разговор «человек ↔ специалист» (слайс DB). Один компонент на обе стороны:
 * правила разные, а вид разговора один, и вторая копия разошлась бы с первой
 * (дословно решение BQ).
 */
export function ProThreadView({
  threadId,
  side,
  blocked,
  blockedBySide,
  blockReason,
  rows,
  locale,
}: {
  threadId: string;
  side: ProSide;
  blocked: boolean;
  /**
   * Кто закрыл разговор (слайс FL). Закрыть вправе любая сторона, и слова у них разные:
   * «вы закрыли» с причиной — тому, кто закрыл, и «собеседник закрыл» — другому.
   */
  blockedBySide: ProSide | null;
  /** Причина видна тому, кто её написал (решение BQ). */
  blockReason: string | null;
  rows: ProMessageRow[];
  locale: string;
}) {
  const t = useTranslations("proChats");
  const to = useTranslations("serviceOrder");
  const format = useFormatter();
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [askBlock, setAskBlock] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Открыл разговор — прочёл (правило BP: непрочитанное считается на человека).
  useEffect(() => {
    void markProThreadRead(threadId);
  }, [threadId]);

  // Свежие сообщения приносит обновление самой страницы: своей выборки у ответа
  // нет, страница лёгкая, а второй путь к тем же строкам разошёлся бы с первым.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const id = window.setInterval(tick, POLL_MS);
    return () => window.clearInterval(id);
  }, [router]);

  function block() {
    start(async () => {
      const res = await blockProThread(threadId, reason);
      if (res.ok) {
        setAskBlock(false);
        setReason("");
        setErr(null);
        router.refresh();
      } else {
        setErr(t(`err.${res.reason}`));
      }
    });
  }

  function unblock() {
    start(async () => {
      const res = await unblockProThread(threadId);
      if (res.ok) {
        setErr(null);
        router.refresh();
      } else {
        setErr(t(`err.${res.reason}`));
      }
    });
  }

  // Правило одно на сервер и на браузер (`postBlockedFor`): писать нельзя в нитку,
  // закрытую **собеседником**; свою блокировку сторона снимает сама, а объяснить её
  // словами вправе тот, кто закрыл.
  const blockedByMe = blocked && (blockedBySide ?? "SPECIALIST") === side;
  const canPost = !blocked || blockedByMe;

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        {rows.length === 0 && <p className="text-[13px] text-muted">{t("empty")}</p>}
        {rows.map((row) =>
          row.orderEvent && row.orderId ? (
            // Карточка шага заказа: текста у неё нет — слова подставляет
            // страница на своём языке (решение DE), а ссылка ведёт в заказ.
            <Link
              key={row.id}
              href={`/${locale}/cabinet/orders/${row.orderId}`}
              className="block rounded-[16px] border border-accent/40 bg-accent/5 px-3 py-2 transition-colors hover:border-accent"
            >
              <div className="mb-1 flex items-center justify-between gap-2 text-[11px] uppercase tracking-wider text-muted">
                <span className="num">#{row.orderNumber}</span>
                <span className="num">
                  {format.dateTime(new Date(row.createdAt), { dateStyle: "short", timeStyle: "short" })}
                </span>
              </div>
              <p className="text-[14px] font-semibold">{to(`event.${row.orderEvent}`)}</p>
              <p className="text-[12px] text-muted">{to("openOrder")}</p>
            </Link>
          ) : (
          <div
            key={row.id}
            className={`rounded-[16px] border px-3 py-2 ${
              row.mine ? "border-accent/40 bg-accent/5" : "border-hairline bg-card-alt"
            }`}
          >
            <div className="mb-1 flex items-center justify-between gap-2 text-[11px] uppercase tracking-wider text-muted">
              <span>{row.mine ? t("you") : t(`sideName.${row.side}`)}</span>
              <span className="num">
                {format.dateTime(new Date(row.createdAt), { dateStyle: "short", timeStyle: "short" })}
              </span>
            </div>
            {/* Пометка «по занятию» (слайс FK): предмет разговора назвал ученик, и
                преподавателю он нужен не меньше — иначе непонятно, откуда этот
                разговор. Время в поясе занятия, как везде у расписания (правило BN). */}
            {row.slot ? (
              <p className="num mb-1 text-[12px] text-muted">
                {t("aboutClass", {
                  name: row.slot.name,
                  when: format.dateTime(new Date(row.slot.startsAt), {
                    timeZone: row.slot.timezone,
                    dateStyle: "short",
                    timeStyle: "short",
                  }),
                })}
              </p>
            ) : null}
            {row.body || row.deleted ? (
              <p className="whitespace-pre-line text-[14px] leading-relaxed">
                {row.deleted ? <span className="text-muted">{t("withdrawn")}</span> : row.body}
              </p>
            ) : null}
            {/* Вложения и точка (слайс FP). Сообщение из одного снимка законно: файл
                сам по себе высказывание, и подписи к нему не требуем. */}
            {(row.attachments ?? []).length > 0 && (
              <div className="mt-2 space-y-2">
                {(row.attachments ?? []).map((media) => (
                  <ChatAttachment key={media.name} messageId={row.id} media={media} />
                ))}
              </div>
            )}
            {row.geo ? (
              <div className="mt-2">
                <ChatGeo locale={locale} geo={row.geo} />
              </div>
            ) : null}
          </div>
          ),
        )}
      </div>

      {blocked && (
        <p className="rounded-[14px] border border-down/40 bg-down/10 px-4 py-3 text-[13px] font-semibold text-down">
          {blockedByMe ? t("blockedByYou", { reason: blockReason ?? "" }) : t("blockedForYou")}
        </p>
      )}

      {canPost ? (
        <ChatComposer threadId={threadId} disabled={pending} onSent={() => router.refresh()} />
      ) : (
        // Строки «только чтение» тут нет: плашка выше уже сказала, что разговор
        // закрыт, и второе предложение о том же читается как сбой (та же
        // болезнь, что «Сообщения клиентов» против «Сообщения покупателей» в BQ).
        null
      )}

      {err && <p className="text-[12.5px] font-semibold text-down">{err}</p>}

      {/* Закрыть разговор вправе любая сторона (слайс FL): дверь, которую адресат не
          может закрыть, — не дверь, а право. Снимает блокировку только тот, кто её
          поставил: закрыл собеседник — ему и открывать. */}
      {!blocked || blockedByMe ? (
        <div className="space-y-2">
          {blocked ? (
            <button type="button" disabled={pending} onClick={unblock} className={CARD_ACTION}>
              {t("unblock")}
            </button>
          ) : askBlock ? (
            <div className="space-y-2">
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t("blockReasonPlaceholder")}
                className="h-12 w-full rounded-[14px] border border-hairline bg-bg-tint px-3 text-base"
              />
              <div className="grid gap-2 sm:grid-cols-2">
                <button type="button" disabled={pending} onClick={block} className={CARD_ACTION}>
                  {t("blockConfirm")}
                </button>
                <button type="button" disabled={pending} onClick={() => setAskBlock(false)} className={CARD_ACTION}>
                  {t("cancel")}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setAskBlock(true)} className={CARD_ACTION}>
              {t("block")}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}
