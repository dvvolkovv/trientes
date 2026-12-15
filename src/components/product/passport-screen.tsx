"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { CardIcon, type CardIconName } from "@/components/company-card/icons";
import type { ScreenChannel } from "@/lib/products/audio";
import { frameRatio } from "@/lib/image-size";

/**
 * Баннер-экран паспорта (ТЗ WPP 10.1), слайс DL.
 *
 * Экран работает «телевизором»: под кадром ряд кнопок, и нажатая кнопка транслирует
 * свой материал в тот же кадр, **не уводя покупателя со страницы**. Приём и правила
 * взяты у баннера предприятия (BY, CE), а не выдуманы заново: кадр чистый — поверх
 * медиа не лежит ни текста, ни кнопок; управление одной полосой под кадром; листание
 * фотографий — родная прокрутка со снапом, а не свой разбор жеста.
 *
 * Пустых каналов не бывает: кнопка рисуется только когда за ней есть материал
 * (`screenChannels`). «Отзывы» и «3D/AR» ТЗ называет — их тут нет честно, в проекте нет
 * ни одной строки отзыва и ни одной модели.
 *
 * Аудиоглавы играют подряд и в фоне: это обычный `<audio>`, а метаданные Media Session
 * дают человеку в машине название, главу и обложку на экране блокировки. Четвёртая
 * глава ТЗ — «Условия у продавца» — не файл, а живые числа предложения, и читает её
 * голос устройства: платный файл при каждой правке цены был бы либо сожжёнными
 * деньгами, либо устаревшей записью.
 */
export type ScreenPhoto = {
  url: string;
  label?: string;
  w?: number;
  h?: number;
  /** Кадр сделан ИИ (слайс GL): значок ставит сам кадр, снять его продавец не может. */
  ai?: boolean;
};
export type ScreenChapter = {
  chapter: string;
  url: string;
  text: string;
  generated: boolean;
};
export type ScreenManual = { url: string; label: string; image: boolean };
export type ScreenPromo = { id: string; title: string; body: string };
/** Фото покупателей (слайс DM): канал «Отзывы» из ТЗ 10.1. */
export type ScreenReviewPhoto = { url: string; author: string };

const ICON: Record<ScreenChannel, CardIconName> = {
  overview: "image",
  listen: "speak",
  usage: "list",
  manual: "book",
  reviews: "star",
  promo: "tag",
};

/**
 * Кадр без своей пропорции: её задаёт сам снимок (слайс FV). Жалоба владельца 11 декабря:
 * вертикальное фото 990×1646 в окне 4:3 теряло голову и низ. Размеры приходят с загрузки,
 * а у снимков постарше их нет — тогда кадр остаётся прежним 4:3 и браузер поправляет его
 * сам, когда картинка загрузилась.
 */
const FRAME =
  "relative w-full overflow-hidden rounded-lg bg-hairline/30 transition-[aspect-ratio] duration-200";
const FRAME_FALLBACK = 4 / 3;
const PILL =
  "h-11 shrink-0 rounded-full border px-4 text-[13px] font-medium flex items-center gap-2 whitespace-nowrap";

export function PassportScreen({
  channels,
  initial,
  photos,
  videoUrl,
  chapters,
  usage,
  manuals,
  promos,
  reviewPhotos = [],
  terms,
  productName,
  language,
  locale,
}: {
  channels: readonly ScreenChannel[];
  initial: ScreenChannel;
  photos: readonly ScreenPhoto[];
  videoUrl: string | null;
  chapters: readonly ScreenChapter[];
  usage: string | null;
  manuals: readonly ScreenManual[];
  promos: readonly ScreenPromo[];
  reviewPhotos?: readonly ScreenReviewPhoto[];
  /** Условия у продавца: готовая строка с живыми числами. Пусто — главы нет. */
  terms: string | null;
  productName: string;
  /** Язык паспорта: на нём записаны главы и на нём читает голос устройства. */
  language: string;
  locale: string;
}) {
  const t = useTranslations("products.screen");
  const [channel, setChannel] = useState<ScreenChannel>(initial);
  const [photo, setPhoto] = useState(0);
  const [full, setFull] = useState(false);
  const [playingVideo, setPlayingVideo] = useState(false);
  /**
   * Выбранная глава. Условия у продавца стоят **в том же списке** последней: нажатие на
   * них обязано менять кадр, а не только включать голос устройства — иначе человек
   * нажал и не увидел ничего (поймано живым прогоном; та же болезнь, что погасшая без
   * объяснения кнопка в BG).
   */
  const [chapter, setChapter] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [termsVoice, setTermsVoice] = useState(false);
  /**
   * Размеры снимков, измеренные браузером. Нужны только тем, у кого их нет в базе:
   * кадр обязан принять форму и у фотографии, загруженной до слайса.
   */
  const [measured, setMeasured] = useState<
    Record<string, { w: number; h: number }>
  >({});
  const trackRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const cover = photos[0]?.url ?? null;
  const shown = photos[photo] ?? photos[0] ?? null;
  const shownSize = shown
    ? shown.w && shown.h
      ? { w: shown.w, h: shown.h }
      : measured[shown.url]
    : null;
  /** Видео показываем широким кадром: у него своя форма, и мерить её нечем. */
  const ratio =
    playingVideo && videoUrl
      ? FRAME_FALLBACK
      : (frameRatio(shownSize ?? null) ?? FRAME_FALLBACK);
  /** Полный список глав экрана: записанные плюс условия, если их есть чем наполнить. */
  const parts: {
    key: string;
    text: string;
    url: string | null;
    generated: boolean;
  }[] = [
    ...chapters.map((c) => ({
      key: c.chapter,
      text: c.text,
      url: c.url,
      generated: c.generated,
    })),
    ...(terms
      ? [{ key: "TERMS", text: terms, url: null, generated: false }]
      : []),
  ];
  const pos = Math.min(Math.max(0, chapter), Math.max(0, parts.length - 1));
  const current = parts[pos] ?? null;
  /** Записанные главы идут подряд; условия — конец списка, дальше ехать некуда. */
  const lastRecorded = chapters.length - 1;

  /** Голос устройства — только у главы условий: файла у неё нет по построению. */
  const speakTerms = useCallback(() => {
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      !terms
    )
      return;
    const synth = window.speechSynthesis;
    if (termsVoice) {
      synth.cancel();
      setTermsVoice(false);
      return;
    }
    const u = new SpeechSynthesisUtterance(terms.slice(0, 4000));
    u.lang = language;
    u.onend = () => setTermsVoice(false);
    u.onerror = () => setTermsVoice(false);
    synth.cancel();
    synth.speak(u);
    setTermsVoice(true);
  }, [terms, language, termsVoice]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window)
        window.speechSynthesis.cancel();
    };
  }, []);

  /**
   * Экран блокировки и фон: метаданные ставятся при смене главы, а кнопки «вперёд» и
   * «назад» ведут по главам — иначе в машине человек не может переключиться вовсе.
   */
  useEffect(() => {
    if (
      typeof navigator === "undefined" ||
      !("mediaSession" in navigator) ||
      !current
    )
      return;
    const ms = navigator.mediaSession;
    ms.metadata = new MediaMetadata({
      title: t(`chapter.${current.key}`),
      artist: productName,
      artwork: cover ? [{ src: cover, sizes: "512x512" }] : undefined,
    });
    const next = () => setChapter((i) => Math.min(lastRecorded, i + 1));
    const prev = () => setChapter((i) => Math.max(0, i - 1));
    try {
      ms.setActionHandler("nexttrack", chapters.length > 1 ? next : null);
      ms.setActionHandler("previoustrack", chapters.length > 1 ? prev : null);
    } catch {
      // Браузер без этих действий — не беда: сами кнопки глав на экране остаются.
    }
  }, [current, chapters.length, lastRecorded, cover, productName, t]);

  useEffect(() => {
    // Снимок из кэша браузера бывает готов раньше, чем React навесил `onLoad`, —
    // события тогда нет вовсе, и кадр остался бы прежним (поймано живым прогоном FV).
    const el = trackRef.current;
    if (!el) return;
    const found: Record<string, { w: number; h: number }> = {};
    el.querySelectorAll<HTMLImageElement>("img[data-photo]").forEach((img) => {
      const url = img.dataset.photo;
      if (!url || !img.complete || !img.naturalWidth || !img.naturalHeight)
        return;
      found[url] = { w: img.naturalWidth, h: img.naturalHeight };
    });
    if (Object.keys(found).length === 0) return;
    setMeasured((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const [url, size] of Object.entries(found)) {
        if (!next[url]) {
          next[url] = size;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [photos]);

  const onPhotoScroll = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setPhoto(
      Math.max(
        0,
        Math.min(
          photos.length - 1,
          Math.round(el.scrollLeft / Math.max(1, el.clientWidth)),
        ),
      ),
    );
  }, [photos.length]);

  return (
    // `min-w-0` обязателен: экран — ячейка сетки, а ячейка по умолчанию растягивается под
    // содержимое, и полоса каналов с её `overflow-x-auto` растягивала страницу до 717 px
    // на экране 390 (поймано измерением, а не глазом).
    <div className="min-w-0">
      <div
        className={FRAME}
        style={
          channel === "overview"
            ? { aspectRatio: String(ratio) }
            : { aspectRatio: String(FRAME_FALLBACK) }
        }
      >
        {channel === "overview" ? (
          playingVideo && videoUrl ? (
            // Свой проигрыватель: чужой принёс бы в карточку свою рекламу и свои слежения.
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <video
              src={videoUrl}
              controls
              autoPlay
              playsInline
              className="w-full h-full object-contain bg-black"
            />
          ) : photos.length > 0 ? (
            <div
              ref={trackRef}
              onScroll={onPhotoScroll}
              className="flex h-full w-full snap-x snap-mandatory overflow-x-auto scrollbar-none"
            >
              {photos.map((p) => (
                <button
                  key={p.url}
                  type="button"
                  onClick={() => setFull(true)}
                  className="relative h-full w-full shrink-0 snap-center"
                  aria-label={p.label ?? productName}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={p.url}
                    alt={p.label ?? productName}
                    data-photo={p.url}
                    className="h-full w-full object-cover"
                    onLoad={(e) => {
                      // Снимок без размеров в базе: меряем сам элемент, иначе кадр
                      // остался бы 4:3 и резал вертикальную фотографию.
                      if (p.w && p.h) return;
                      const el = e.currentTarget;
                      if (!el.naturalWidth || !el.naturalHeight) return;
                      setMeasured((prev) =>
                        prev[p.url]
                          ? prev
                          : {
                              ...prev,
                              [p.url]: {
                                w: el.naturalWidth,
                                h: el.naturalHeight,
                              },
                            },
                      );
                    }}
                  />
                  {/* Метка «ИИ» (слайс GL): покупатель должен знать, что кадр
                      нарисован, а не снят. Снять её продавец не может — флаг ставит
                      сервер при записи полей. */}
                  {p.ai ? (
                    <span className="absolute bottom-2 end-2 rounded-md bg-black/70 px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-white">
                      {t("aiPhoto")}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          ) : videoUrl ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <video
              src={videoUrl}
              controls
              playsInline
              className="w-full h-full object-contain bg-black"
            />
          ) : null
        ) : null}

        {channel === "listen" ? (
          <div className="absolute inset-0 flex">
            {cover ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={cover}
                alt=""
                className="absolute inset-0 h-full w-full object-cover opacity-25"
              />
            ) : null}
            <div className="relative flex-1 overflow-y-auto p-4 md:p-6">
              <p className="text-[11px] uppercase tracking-[0.18em] text-muted mb-2">
                {current ? t(`chapter.${current.key}`) : ""}
              </p>
              {/* Субтитры главы: на экране ровно тот текст, который звучит. */}
              <p className="whitespace-pre-line leading-relaxed text-[15px]">
                {current?.text ?? ""}
              </p>
            </div>
          </div>
        ) : null}

        {channel === "usage" ? (
          <div className="absolute inset-0 overflow-y-auto p-4 md:p-6">
            <p className="text-[11px] uppercase tracking-[0.18em] text-muted mb-2">
              {t("channel.usage")}
            </p>
            <p className="whitespace-pre-line leading-relaxed text-[15px]">
              {usage ?? ""}
            </p>
          </div>
        ) : null}

        {channel === "manual" ? (
          <div className="absolute inset-0 overflow-y-auto">
            {manuals[0]?.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={manuals[0].url}
                alt={manuals[0].label}
                className="w-full object-contain"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                <CardIcon name="book" className="h-8 w-8 opacity-60" />
                <p className="text-sm text-muted">{t("manualHint")}</p>
              </div>
            )}
          </div>
        ) : null}

        {channel === "reviews" ? (
          <div className="absolute inset-0 overflow-y-auto p-2">
            <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
              {reviewPhotos.map((p) => (
                <figure key={p.url} className="overflow-hidden rounded-md">
                  {/* eslint-disable-next-line @next/next/no-img-element */}

                  <img
                    src={p.url}
                    alt=""
                    className="h-28 w-full object-cover"
                  />

                  <figcaption className="px-1 py-0.5 text-[11px] text-muted">
                    {p.author}
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        ) : null}

        {channel === "promo" ? (
          <div className="absolute inset-0 overflow-y-auto p-4 md:p-6">
            <p className="text-[11px] uppercase tracking-[0.18em] text-muted mb-2">
              {t("channel.promo")}
            </p>
            {promos.map((p) => (
              <div key={p.id} className="mb-4">
                <p className="font-semibold mb-1">{p.title}</p>
                <p className="whitespace-pre-line text-[15px] leading-relaxed">
                  {p.body}
                </p>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/*
        Полоса каналов. Кнопка 44 px и подпись словами: голый значок не говорит ничего.
        Канал один — полосы нет вовсе (слайс FV): жалоба владельца «кнопка «Обзор» не
        работает» была верной, нажимать там было нечего (правило BI).
      */}
      <div
        className={`mt-3 flex gap-2 overflow-x-auto scrollbar-none ${channels.length > 1 ? "" : "hidden"}`}
        role="tablist"
        aria-label={t("tabs")}
      >
        {channels.map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            aria-selected={c === channel}
            onClick={() => {
              setChannel(c);
              setPlayingVideo(false);
            }}
            className={`${PILL} ${c === channel ? "border-accent text-accent" : "border-hairline hover:border-accent"}`}
          >
            <CardIcon name={ICON[c]} className="h-4 w-4" />
            {t(`channel.${c}`)}
          </button>
        ))}
      </div>

      {/*
        Лента миниатюр вместо точек (слайс FV): точки говорят «снимков пять», а лента —
        какие именно. Нажатие ведёт прямо к нужному, а не листает по одному.
      */}
      {channel === "overview" && (photos.length > 1 || videoUrl) ? (
        <div className="mt-3 flex gap-2 overflow-x-auto scrollbar-none">
          {photos.map((p, i) => (
            <button
              key={p.url}
              type="button"
              onClick={() => {
                setPlayingVideo(false);
                setPhoto(i);
                const el = trackRef.current;
                if (el)
                  el.scrollTo({ left: i * el.clientWidth, behavior: "smooth" });
              }}
              aria-label={p.label ?? `${i + 1}`}
              aria-current={i === photo && !playingVideo}
              className={`h-14 w-14 shrink-0 overflow-hidden rounded-md border-2 ${
                i === photo && !playingVideo
                  ? "border-accent"
                  : "border-transparent opacity-70"
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
          {videoUrl ? (
            <button
              type="button"
              onClick={() => setPlayingVideo((v) => !v)}
              aria-label={t("video")}
              className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-md border-2 bg-hairline/40 ${
                playingVideo
                  ? "border-accent text-accent"
                  : "border-transparent"
              }`}
            >
              <CardIcon name="play" className="h-5 w-5" />
            </button>
          ) : null}
        </div>
      ) : null}

      {channel === "listen" ? (
        <div className="mt-3">
          <div className="flex flex-wrap gap-2">
            {parts.map((c, i) => (
              <button
                key={c.key}
                type="button"
                onClick={() => {
                  setChapter(i);
                  setSpeaking(Boolean(c.url));
                  if (
                    !c.url &&
                    typeof window !== "undefined" &&
                    "speechSynthesis" in window
                  ) {
                    window.speechSynthesis.cancel();
                    setTermsVoice(false);
                  }
                }}
                className={`${PILL} ${i === pos ? "border-accent text-accent" : "border-hairline"}`}
              >
                {t(`chapter.${c.key}`)}
              </button>
            ))}
          </div>

          {current?.url ? (
            <>
              {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
              <audio
                ref={audioRef}
                key={current.url}
                src={current.url}
                controls
                autoPlay={speaking}
                preload="none"
                className="mt-3 w-full"
                // Главы идут подряд: дослушал «что это» — пошло «для кого». Это и есть
                // «слушается в фоне», а не ещё один проигрыватель. На условиях поток
                // останавливается: записи у них нет по построению.
                onEnded={() => {
                  if (pos < lastRecorded) {
                    setChapter(pos + 1);
                    setSpeaking(true);
                  }
                }}
              />
              <p className="mt-2 text-[11px] text-muted">
                {current.generated
                  ? t("voiceSynth", { lang: language })
                  : t("voiceOwn")}
              </p>
            </>
          ) : current ? (
            <>
              <button
                type="button"
                onClick={speakTerms}
                aria-pressed={termsVoice}
                className={`${PILL} mt-3 border-hairline ${termsVoice ? "border-accent text-accent" : ""}`}
              >
                <CardIcon name="speak" className="h-4 w-4" />
                {termsVoice ? t("termsStop") : t("termsRead")}
              </button>
              {/* Почему тут нет записи — сказано прямо, а не оставлено на догадку. */}
              <p className="mt-2 text-[11px] text-muted">{t("termsDevice")}</p>
            </>
          ) : null}
        </div>
      ) : null}

      {channel === "manual" ? (
        <ul className="mt-3 flex flex-col gap-2">
          {manuals.map((m) => (
            <li key={m.url}>
              <a
                href={m.url}
                target="_blank"
                rel="noopener noreferrer"
                className={`${PILL} inline-flex border-hairline`}
              >
                <CardIcon name="book" className="h-4 w-4" />
                {m.label}
              </a>
            </li>
          ))}
        </ul>
      ) : null}

      {channel === "promo" ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {promos.map((p) => (
            <Link
              key={p.id}
              href={`/${locale}/promo/${p.id}`}
              className={`${PILL} border-hairline`}
            >
              <CardIcon name="tag" className="h-4 w-4" />
              {p.title}
            </Link>
          ))}
        </div>
      ) : null}

      {full && photos[photo] ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/95"
          onClick={() => setFull(false)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photos[photo].url}
            alt=""
            className="max-h-full max-w-full object-contain"
          />
          {photos[photo].ai ? (
            <span className="absolute bottom-6 start-1/2 -translate-x-1/2 rounded-md bg-black/70 px-2 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-white">
              {t("aiPhoto")}
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => setFull(false)}
            className="absolute end-4 top-4 h-12 rounded-md bg-card px-4 text-sm"
          >
            {t("close")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
