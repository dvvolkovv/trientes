"use client";

import { useTranslations } from "next-intl";
import { chatMediaUrl, type ProAttachment } from "@/lib/specialists/chat-media";

/**
 * Вложение в разговоре (слайс FP). Картинку рисуем на месте, голос даём
 * проигрывателю, документ — ссылкой: отрисовать pdf нечем (решение DE).
 *
 * Файл отдаёт **наш маршрут с проверкой стороны нитки**, а не nginx, поэтому у
 * `<img>` и `<audio>` обычный адрес — сеанс несёт cookie.
 */
export function ChatAttachment({ messageId, media }: { messageId: string; media: ProAttachment }) {
  const t = useTranslations("proChats");
  const href = chatMediaUrl(messageId, media.name);
  const kb = Math.max(1, Math.round(media.size / 1024));

  if (media.kind === "photo") {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="block">
        <img
          src={href}
          alt={media.filename}
          className="max-h-64 w-full rounded-[12px] border border-hairline object-cover"
        />
      </a>
    );
  }

  if (media.kind === "voice") {
    return (
      <div className="rounded-[12px] border border-hairline bg-bg-tint px-2 py-2">
        <p className="mb-1 text-[11px] uppercase tracking-wider text-muted">{t("voiceNote")}</p>
        {/* Расшифровки голоса у нас нет: своего распознавания речи в проекте нет вовсе. */}
        <audio src={href} controls preload="none" className="w-full" />
      </div>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="flex min-h-12 items-center gap-2 rounded-[12px] border border-hairline bg-bg-tint px-3 py-2 text-[13px] font-semibold"
    >
      <span aria-hidden>📄</span>
      <span className="min-w-0 flex-1 truncate">{media.filename}</span>
      <span className="num shrink-0 text-[12px] text-muted">{kb} KB</span>
    </a>
  );
}
