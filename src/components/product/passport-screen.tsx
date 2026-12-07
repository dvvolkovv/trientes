"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { CardIcon, type CardIconName } from "@/components/company-card/icons";
import type { ScreenChannel } from "@/lib/products/audio";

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
export type ScreenPhoto = { url: string; label?: string };
export type ScreenChapter = { chapter: string; url: string; text: string; generated: boolean };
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

const FRAME = "relative w-full aspect-[4/3] md:aspect-[16/10] overflow-hidden rounded-lg bg-hairline/30";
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
  const trackRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const cover = photos[0]?.url ?? null;
  /** Полный список глав экрана: записанные плюс условия, если их есть чем наполнить. */
  const parts: { key: string; text: string; url: string | null; generated: boolean }[] = [
    ...chapters.map((c) => ({ key: c.chapter, text: c.text, url: c.url, generated: c.generated })),
    ...(terms ? [{ key: "TERMS", text: terms, url: null, generated: false }] : []),
  ];
  const pos = Math.min(Math.max(0, chapter), Math.max(0, parts.length - 1));
  const current = parts[pos] ?? null;
  /** Записанные главы идут подряд; условия — конец списка, дальше ехать некуда. */
  const lastRecorded = chapters.length - 1;

  /** Голос устройства — только у главы условий: файла у неё нет по построению. */
  const speakTerms = useCallback(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || !terms) return;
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
      if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    };
  }, []);

  /**
   * Экран блокировки и фон: метаданные ставятся при смене главы, а кнопки «вперёд» и
   * «назад» ведут по главам — иначе в машине человек не может переключиться вовсе.
   */
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator) || !current) return;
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

  const onPhotoScroll = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setPhoto(Math.max(0, Math.min(photos.length - 1, Math.round(el.scrollLeft / Math.max(1, el.clientWidth)))));
  }, [photos.length]);

  return (
    // `min-w-0` обязателен: экран — ячейка сетки, а ячейка по умолчанию растягивается под
    // содержимое, и полоса каналов с её `overflow-x-auto` растягивала страницу до 717 px
    // на экране 390 (поймано измерением, а не глазом).
    <div className="min-w-0">
      <div className={FRAME}>
        {channel === "overview" ? (
          playingVideo && videoUrl ? (
            // Свой проигрыватель: чужой принёс бы в карточку свою рекламу и свои слежения.
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <video src={videoUrl} controls autoPlay playsInline className="w-full h-full object-contain bg-black" />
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
                  className="h-full w-full shrink-0 snap-center"
                  aria-label={p.label ?? productName}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt={p.label ?? productName} className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          ) : videoUrl ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <video src={videoUrl} controls playsInline className="w-full h-full object-contain bg-black" />
          ) : null
        ) : null}

        {channel === "listen" ? (
          <div className="absolute inset-0 flex">
            {cover ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={cover} alt="" className="absolute inset-0 h-full w-full object-cover opacity-25" />
            ) : null}
            <div className="relative flex-1 overflow-y-auto p-4 md:p-6">
              <p className="text-[11px] uppercase tracking-[0.18em] text-muted mb-2">
                {current ? t(`chapter.${current.key}`) : ""}
              </p>
              {/* Субтитры главы: на экране ровно тот текст, который звучит. */}
              <p className="whitespace-pre-line leading-relaxed text-[15px]">{current?.text ?? ""}</p>
            </div>
          </div>
        ) : null}

        {channel === "usage" ? (
          <div className="absolute inset-0 overflow-y-auto p-4 md:p-6">
            <p className="text-[11px] uppercase tracking-[0.18em] text-muted mb-2">{t("channel.usage")}</p>
            <p className="whitespace-pre-line leading-relaxed text-[15px]">{usage ?? ""}</p>
          </div>
        ) : null}

        {channel === "manual" ? (
          <div className="absolute inset-0 overflow-y-auto">
            {manuals[0]?.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={manuals[0].url} alt={manuals[0].label} className="w-full object-contain" />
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

                  <img src={p.url} alt="" className="h-28 w-full object-cover" />

                  <figcaption className="px-1 py-0.5 text-[11px] text-muted">{p.author}</figcaption>

                </figure>

              ))}

            </div>

          </div>

        ) : null}


        {channel === "promo" ? (
          <div className="absolute inset-0 overflow-y-auto p-4 md:p-6">
            <p className="text-[11px] uppercase tracking-[0.18em] text-muted mb-2">{t("channel.promo")}</p>
            {promos.map((p) => (
              <div key={p.id} className="mb-4">
                <p className="font-semibold mb-1">{p.title}</p>
                <p className="whitespace-pre-line text-[15px] leading-relaxed">{p.body}</p>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Полоса каналов. Кнопка 44 px и подпись словами: голый значок не говорит ничего. */}
      <div className="mt-3 flex gap-2 overflow-x-auto scrollbar-none" role="tablist" aria-label={t("tabs")}>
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

      {channel === "overview" ? (
        <div className="mt-3 flex items-center gap-3">
          {photos.length > 1 ? (
            <div className="flex gap-1.5" aria-hidden>
              {photos.map((p, i) => (
                <span
                  key={p.url}
                  className={`h-1.5 w-1.5 rounded-full ${i === photo && !playingVideo ? "bg-accent" : "bg-hairline"}`}
                />
              ))}
            </div>
          ) : null}
          {videoUrl ? (
            <button
              type="button"
              onClick={() => setPlayingVideo((v) => !v)}
              className={`${PILL} ml-auto ${playingVideo ? "border-accent text-accent" : "border-hairline"}`}
            >
              <CardIcon name="play" className="h-4 w-4" />
              {playingVideo ? t("photos") : t("video")}
            </button>
          ) : null}
        </div>
      ) : null}

      {/*
        Права на материал (ТЗ ядра 12.7, слайс EK). Ссылка несёт **показанный сейчас**
        кадр, а не первый: правообладатель заявляет права на то, что видит, и
        подставленный не тот файл скрыл бы невиновный кадр.
      */}
      {channel === "overview" && (playingVideo ? videoUrl : photos[photo]?.url) ? (
        <div className="mt-2">
          <Link
            href={`/${locale}/media-claim?a=${encodeURIComponent(
              (playingVideo ? videoUrl : photos[photo]?.url) ?? "",
            )}`}
            className="text-[11.5px] text-muted underline decoration-dotted"
          >
            {t("rightsClaim")}
          </Link>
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
                  if (!c.url && typeof window !== "undefined" && "speechSynthesis" in window) {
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
                {current.generated ? t("voiceSynth", { lang: language }) : t("voiceOwn")}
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
              <a href={m.url} target="_blank" rel="noopener noreferrer" className={`${PILL} inline-flex border-hairline`}>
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
            <Link key={p.id} href={`/${locale}/promo/${p.id}`} className={`${PILL} border-hairline`}>
              <CardIcon name="tag" className="h-4 w-4" />
              {p.title}
            </Link>
          ))}
        </div>
      ) : null}

      {full && photos[photo] ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/95" onClick={() => setFull(false)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photos[photo].url} alt="" className="max-h-full max-w-full object-contain" />
          <button type="button" onClick={() => setFull(false)} className="absolute right-4 top-4 h-12 rounded-md bg-card px-4 text-sm">
            {t("close")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
