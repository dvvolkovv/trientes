"use client";

import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { CARD_ACTION } from "@/lib/company-card-ui";
import { MINI_PHOTOS_MAX } from "@/lib/mini/rules";
import { MediaRightsConsent } from "@/components/media/rights-consent";

/**
 * Первый шаг мастера (ТЗ 20.1): «сфотографировать».
 *
 * Файлы уходят на сервер **сразу**, а не копятся в браузере: второй шаг отдаёт их
 * модели ссылками (§ 2.4 спеки), и держать их до конца мастера значило бы либо грузить
 * восемь мегабайт в тело запроса к модели, либо лишить помощника фотографий вовсе.
 *
 * Мульти-выбор — одно нажатие на несколько кадров (приём CE): пачка, не влезающая в
 * потолок, отвергается **до** загрузки своими словами, а не грузится с молчаливой
 * потерей половины — тот дефект CE поймал живым прогоном.
 */
export function MiniMediaField({
  miniId,
  photos,
  videoUrl,
  onChange,
}: {
  miniId: string | null;
  photos: string[];
  videoUrl: string | null;
  onChange: (patch: { photos?: string[]; videoUrl?: string | null }) => void;
}) {
  const t = useTranslations("cabinetMini.media");
  const photoInput = useRef<HTMLInputElement | null>(null);
  const videoInput = useRef<HTMLInputElement | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Согласие на права (слайс EK): без него кнопки загрузки погашены, а маршрут отвечает
  // `rights_required` — экран без серверной проверки защитой не является (дыра BA).
  const [rights, setRights] = useState(false);
  const [pending, start] = useTransition();

  const room = MINI_PHOTOS_MAX - photos.length;

  async function upload(file: File, kind: "photo" | "video"): Promise<string | null> {
    const form = new FormData();
    form.set("file", file);
    form.set("kind", kind);
    form.set("rights", "1");
    if (miniId) form.set("miniId", miniId);
    const res = await fetch("/api/mini/media/upload", { method: "POST", body: form });
    const json = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
    if (!res.ok || !json?.url) {
      setErr(t(`err.${json?.error ?? "upstream"}`));
      return null;
    }
    return json.url;
  }

  function pickPhotos(files: FileList | null) {
    setErr(null);
    if (!files || files.length === 0) return;
    if (files.length > room) {
      setErr(t("err.too_many", { room }));
      return;
    }
    const list = Array.from(files);
    start(async () => {
      const added: string[] = [];
      for (const file of list) {
        const url = await upload(file, "photo");
        if (!url) break;
        added.push(url);
      }
      if (added.length > 0) onChange({ photos: [...photos, ...added] });
    });
  }

  function pickVideo(files: FileList | null) {
    setErr(null);
    const file = files?.[0];
    if (!file) return;
    start(async () => {
      const url = await upload(file, "video");
      if (url) onChange({ videoUrl: url });
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {photos.map((url, i) => (
          <div key={url} className="relative">
            {/* Свой файл, отдаёт nginx — обычный <img>, как во всех медиа проекта. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt=""
              className="h-20 w-20 rounded-[12px] border border-hairline object-cover"
            />
            <button
              type="button"
              onClick={() => onChange({ photos: photos.filter((p) => p !== url) })}
              className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full border border-hairline bg-card text-[13px] font-bold"
              aria-label={t("remove", { no: i + 1 })}
            >
              ×
            </button>
          </div>
        ))}
      </div>

      <input
        ref={photoInput}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        hidden
        onChange={(e) => {
          pickPhotos(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={videoInput}
        type="file"
        accept="video/mp4"
        hidden
        onChange={(e) => {
          pickVideo(e.target.files);
          e.target.value = "";
        }}
      />

      <MediaRightsConsent checked={rights} onChange={setRights} disabled={pending} />

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending || room <= 0 || !rights}
          onClick={() => photoInput.current?.click()}
          className={CARD_ACTION}
        >
          {t("addPhoto")}
        </button>
        <button
          type="button"
          disabled={pending || !rights}
          onClick={() => videoInput.current?.click()}
          className={CARD_ACTION}
        >
          {videoUrl ? t("replaceVideo") : t("addVideo")}
        </button>
        {videoUrl && (
          <button type="button" onClick={() => onChange({ videoUrl: null })} className={CARD_ACTION}>
            {t("removeVideo")}
          </button>
        )}
      </div>

      {room <= 0 && <p className="text-[12px] text-muted">{t("full", { max: MINI_PHOTOS_MAX })}</p>}
      {videoUrl && <p className="text-[12px] text-muted">{t("videoAdded")}</p>}
      {err && <p className="text-[12.5px] font-semibold text-down">{err}</p>}
      <p className="text-[12px] text-muted">{t("hint", { max: MINI_PHOTOS_MAX })}</p>
    </div>
  );
}
