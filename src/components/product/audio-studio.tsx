"use client";

import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { AD_VOICES, AD_VOICE_STYLES, AD_VOICE_DEFAULT, AD_VOICE_STYLE_DEFAULT } from "@/lib/ads/rules";
import { removeProductAudio, setProductAudio } from "@/app/actions/product-audio";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { MediaRightsConsent } from "@/components/media/rights-consent";

/**
 * Студия аудиоверсии паспорта (ТЗ WPP 5.1), слайс DL.
 *
 * Главы озвучиваются **по одной**: правка «для кого» переозвучивает одну главу, а не
 * три — платим за изменённое. Три пути те же, что у рекламы (BZ): наш синтез, своя
 * запись автора (она сильнее — синтез её не перетирает) и ничего, тогда текст прочитает
 * голос устройства.
 *
 * Текст главы собирает сервер (`chapterText`) и присылает готовым: продавец видит ровно
 * то, что будет звучать, а не отдельную «форму для озвучки», которая разошлась бы с
 * паспортом.
 */
export type StudioChapter = {
  chapter: string;
  text: string;
  url: string | null;
  generated: boolean;
  voice: string | null;
  stale: boolean;
  /** Размер записи: продавцу важно, что он грузит и что весит у покупателя. */
  bytes: number | null;
};

/**
 * Слова отказа. Незнакомый код не печатаем путём ключа: у маршрута и действия отказы
 * разные, и новый код должен читаться хоть как-то (правило журнала).
 */
function errorWords(t: (key: string) => string, code: string): string {
  try {
    const text = t(`error.${code}`);
    if (text && !text.includes(`error.${code}`)) return text;
  } catch {
    /* строки нет — ниже общая фраза */
  }
  return t("error.voice_upstream");
}

export function ProductAudioStudio({
  companyId,
  productId,
  language,
  chapters,
}: {
  companyId: string;
  productId: string;
  language: string;
  chapters: readonly StudioChapter[];
}) {
  const t = useTranslations("cabinetProducts.audio");
  const [voice, setVoice] = useState<string>(AD_VOICE_DEFAULT);
  const [style, setStyle] = useState<string>(AD_VOICE_STYLE_DEFAULT);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [, start] = useTransition();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploadFor, setUploadFor] = useState<string | null>(null);
  /** Согласие на права для своей записи (слайс EK): синтезу оно не нужно, файлу нужно. */
  const [rights, setRights] = useState(false);

  const field = "w-full rounded-md border border-hairline bg-card px-3 py-2 text-sm";
  const label = "mb-1 block text-[11px] uppercase tracking-wider text-muted";

  async function voiceChapter(chapter: string) {
    setBusy(chapter);
    setError(null);
    setDone(null);
    try {
      const res = await fetch("/api/products/voice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ companyId, productId, chapter, voice, style }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; url?: string; voice?: string; style?: string; textHash?: string; size?: number; error?: string }
        | null;
      if (!res.ok || !data?.ok || !data.url) {
        setError(data?.error ?? "voice_upstream");
        return;
      }
      const saved = await setProductAudio(companyId, productId, {
        chapter,
        url: data.url,
        generated: true,
        voice: data.voice ?? voice,
        style: data.style ?? style,
        textHash: data.textHash,
        bytes: data.size,
      });
      if (!saved || saved.ok !== true) {
        setError(saved && "reason" in saved ? saved.reason : "save_failed");
        return;
      }
      setDone(chapter);
      start(() => {
        // Страница перечитает главы сама: состояние считает сервер, а не этот компонент.
        window.location.reload();
      });
    } catch {
      setError("voice_upstream");
    } finally {
      setBusy(null);
    }
  }

  async function upload(chapter: string, file: File) {
    setBusy(chapter);
    setError(null);
    try {
      const form = new FormData();
      form.set("companyId", companyId);
      form.set("slot", "audio");
      form.set("file", file);
      form.set("rights", "1");
      const res = await fetch("/api/products/media/upload", { method: "POST", body: form });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; url?: string; size?: number; error?: string }
        | null;
      if (!res.ok || !data?.ok || !data.url) {
        setError(data?.error ?? "upload_failed");
        return;
      }
      const saved = await setProductAudio(companyId, productId, {
        chapter,
        url: data.url,
        generated: false,
        bytes: data.size,
      });
      if (!saved || saved.ok !== true) {
        setError(saved && "reason" in saved ? saved.reason : "save_failed");
        return;
      }
      window.location.reload();
    } catch {
      setError("upload_failed");
    } finally {
      setBusy(null);
    }
  }

  async function remove(chapter: string) {
    setBusy(chapter);
    setError(null);
    const res = await removeProductAudio(companyId, productId, chapter);
    setBusy(null);
    if (!res || res.ok !== true) {
      setError(res && "reason" in res ? res.reason : "save_failed");
      return;
    }
    window.location.reload();
  }

  if (chapters.length === 0) {
    return <p className="text-sm text-muted">{t("empty")}</p>;
  }

  return (
    <div>
      <p className="mb-4 text-sm text-muted">{t("hint", { lang: language })}</p>

      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <div>
          <label className={label} htmlFor="audio-voice">
            {t("voice")}
          </label>
          <select id="audio-voice" className={field} value={voice} onChange={(e) => setVoice(e.target.value)}>
            {AD_VOICES.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="audio-style">
            {t("style")}
          </label>
          <select id="audio-style" className={field} value={style} onChange={(e) => setStyle(e.target.value)}>
            {AD_VOICE_STYLES.map((s) => (
              <option key={s} value={s}>
                {t(`styleName.${s}`)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <ul className="flex flex-col gap-4">
        {chapters.map((c) => (
          <li key={c.chapter} className="rounded-lg border border-hairline p-3">
            <p className="text-[11px] uppercase tracking-wider text-muted">{t(`chapter.${c.chapter}`)}</p>
            <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm">{c.text || t("chapterEmpty")}</p>

            {c.url ? (
              <>
                {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                <audio src={c.url} controls preload="none" className="mt-3 w-full" />
                <p className="mt-1 text-[11px] text-muted">
                  {c.generated ? t("madeBySynth", { voice: c.voice ?? "" }) : t("madeByAuthor")}
                  {c.bytes ? ` · ${Math.max(1, Math.round(c.bytes / 1024))} ${t("kb")}` : ""}
                  {c.stale ? ` · ${t("staleText")}` : ""}
                </p>
              </>
            ) : (
              <p className="mt-2 text-[11px] text-muted">{t("noRecord")}</p>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
              {/* У главы со своей записью кнопки синтеза нет вовсе: нажатие всё равно
                  отвергается, а обманка хуже отказа (правило BI). Почему её нет —
                  сказано строкой ниже. */}
              {c.text && !(c.url && !c.generated) ? (
                <button
                  type="button"
                  className={ADMIN_BUTTON}
                  disabled={busy === c.chapter}
                  onClick={() => voiceChapter(c.chapter)}
                >
                  {busy === c.chapter ? t("working") : c.url && c.generated ? t("again") : t("voiceIt")}
                </button>
              ) : null}
              <button
                type="button"
                className={ADMIN_BUTTON_SECONDARY}
                disabled={busy === c.chapter || !rights}
                onClick={() => {
                  setUploadFor(c.chapter);
                  fileRef.current?.click();
                }}
              >
                {t("uploadOwn")}
              </button>
              {c.url ? (
                <button
                  type="button"
                  className={ADMIN_BUTTON_SECONDARY}
                  disabled={busy === c.chapter}
                  onClick={() => remove(c.chapter)}
                >
                  {t("remove")}
                </button>
              ) : null}
            </div>
            {c.url && !c.generated ? <p className="mt-2 text-[11px] text-muted">{t("ownKeeps")}</p> : null}
            {done === c.chapter ? <p className="mt-2 text-sm text-accent">{t("saved")}</p> : null}
          </li>
        ))}
      </ul>

      <div className="mt-3">
        <MediaRightsConsent checked={rights} onChange={setRights} disabled={busy !== null} />
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="audio/mpeg,audio/mp4,audio/ogg,audio/x-m4a"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          const chapter = uploadFor;
          e.target.value = "";
          if (file && chapter) void upload(chapter, file);
        }}
      />

      {error ? (
        <p className="mt-3 text-sm text-red-500">
          {/* Отказы называются словами: «не настроено», «слишком длинно», «служба молчит»
              и «потолок на сутки» — четыре разные беды (правило BG). */}
          {errorWords(t, error)}
        </p>
      ) : null}
    </div>
  );
}
