"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";

/**
 * Плеер урока (слайс EC) — «плеер Trientes» из ТЗ: обычный `<video>` по подписанной
 * ссылке, которую выдаёт сервер. Своего проигрывателя не изобретаем: родной умеет
 * перемотку, полный экран, скорость и картинку-в-картинке, а nginx отдаёт `Range`.
 *
 * Ссылка запрашивается **нажатием**, а не при отрисовке страницы: иначе каждый показ
 * страницы заводил бы устройство в учёте и тратил подпись на того, кто смотреть не стал.
 */
export function LessonPlayer({
  lessonId,
  label,
  variant = "primary",
}: {
  lessonId: string;
  label: string;
  variant?: "primary" | "secondary";
}) {
  const t = useTranslations("course");
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/course-video/link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lessonId }),
      });
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setError(data.error ?? "watch_failed");
        return;
      }
      setUrl(data.url);
    } catch {
      setError("watch_failed");
    } finally {
      setBusy(false);
    }
  }

  if (url) {
    return (
      <div className="mt-2">
        {/* eslint-disable-next-line jsx-a11y/media-has-caption -- субтитров у урока нет: их никто не писал, и пустая дорожка хуже отсутствия */}
        <video src={url} controls playsInline preload="metadata" className="w-full rounded-lg bg-black" />
        <p className="mt-1 text-[11px] text-muted">{t("linkTtl")}</p>
      </div>
    );
  }

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={open}
        disabled={busy}
        className={variant === "primary" ? ADMIN_BUTTON : ADMIN_BUTTON_SECONDARY}
      >
        {busy ? t("loading") : label}
      </button>
      {error ? <p className="mt-1 text-xs text-rose-400">{t(`watchError.${error}`)}</p> : null}
    </div>
  );
}
