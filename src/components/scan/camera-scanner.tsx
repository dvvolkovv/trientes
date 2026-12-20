"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Камера на весь экран и чтение кадров (слайс HP; код переехал из сканера штрихкода BB-2).
 *
 * Полотно, разрешение, задняя камера, нативный читатель и запасной разбор кадра — одно на
 * проект: вторая копия камеры разошлась бы с первой (болезнь AU, урок BX). Что именно
 * читать, говорит вызывающий (`decoder`), и слова он тоже приносит свои: у сканера
 * штрихкода и у сканера билета разные подписи, и общая фраза врала бы одной из сторон.
 */

const SCAN_INTERVAL_MS = 120;
const MAX_SCAN_WIDTH = 640;

type NativeDetector = { detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type DetectorCtor = {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats?: () => Promise<string[]>;
};

export type ScanDecoder = {
  /** Форматы для браузерного `BarcodeDetector`. */
  formats: readonly string[];
  /** Ответ нативного читателя → код или `null`, если он нам не подходит. */
  fromNative: (raw: string) => string | null;
  /** Запасной разбор кадра там, где нативного читателя нет (весь Safari). */
  fromFrame: (frame: ImageData) => string | null;
  /**
   * Сколько раз подряд код должен прочитаться. У EAN два: контрольная цифра не ловит
   * осечку, сложившуюся в годный код. У QR один: своя коррекция ошибок плюс проверка
   * токена на сервере, а второе чтение задерживает очередь у двери.
   */
  confirmations: number;
};

export type ScanLabels = {
  title: string;
  hint: string;
  /** Что сказать, когда камеры нет или в ней отказано. */
  manual: string;
  cancel: string;
  error: (reason: "camera_denied" | "camera_missing" | "failed") => string;
};

async function makeNativeDetector(formats: readonly string[]): Promise<NativeDetector | null> {
  const ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  if (!ctor) return null;
  try {
    const supported = (await ctor.getSupportedFormats?.()) ?? formats;
    const usable = formats.filter((f) => supported.includes(f));
    if (usable.length === 0) return null;
    return new ctor({ formats: [...usable] });
  } catch {
    return null;
  }
}

function cameraError(error: unknown): "camera_denied" | "camera_missing" | "failed" {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "camera_denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "camera_missing";
  return "failed";
}

/**
 * Есть ли чем снимать. Проверка в эффекте, а не при отрисовке: на сервере `navigator`
 * нет, и разметка сервера с браузером обязаны совпасть (урок BY).
 */
export function useCameraSupported(): boolean {
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    setSupported(typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia));
  }, []);
  return supported;
}

export function CameraScanner({
  decoder,
  labels,
  onCode,
  onClose,
  frameClassName,
}: {
  decoder: ScanDecoder;
  labels: ScanLabels;
  onCode: (code: string) => void;
  onClose: () => void;
  /** Окно наводки: у линейного кода оно низкое и широкое, у QR — квадратное. */
  frameClassName?: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<"camera_denied" | "camera_missing" | "failed" | null>(null);
  const [live, setLive] = useState(false);
  // Обработчик и правила держим ссылкой: придите они в зависимости эффекта — камера
  // перезапускалась бы на каждую отрисовку родителя, то есть мигала бы в руках.
  const report = useRef(onCode);
  report.current = onCode;
  const read = useRef(decoder);
  read.current = decoder;

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let busy = false;
    let detector: NativeDetector | null = null;
    const seen = new Map<string, number>();
    const canvas = document.createElement("canvas");

    const release = () => {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = null;
      stream?.getTracks().forEach((track) => track.stop());
      const video = videoRef.current;
      if (video) video.srcObject = null;
    };

    const tick = async () => {
      if (busy || stopped) return;
      busy = true;
      try {
        const video = videoRef.current;
        if (!video || video.readyState < 2 || !video.videoWidth) return;

        const scale = Math.min(1, MAX_SCAN_WIDTH / video.videoWidth);
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        let code: string | null = null;
        if (detector) {
          try {
            for (const found of await detector.detect(canvas)) {
              const value = read.current.fromNative(found.rawValue);
              if (value) {
                code = value;
                break;
              }
            }
          } catch {
            // Браузерный читатель сорвался — дальше читаем своим, а не бросаем кадры.
            detector = null;
          }
        }
        if (!code) code = read.current.fromFrame(ctx.getImageData(0, 0, canvas.width, canvas.height));
        if (!code || stopped) return;

        const times = (seen.get(code) ?? 0) + 1;
        seen.set(code, times);
        if (times < read.current.confirmations) return;

        release();
        report.current(code);
      } finally {
        busy = false;
      }
    };

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          // Задняя камера — та, которой наводят на экран человека; «ideal», а не «exact»:
          // на ноутбуке задней камеры нет, и жёсткое требование закрыло бы сканер совсем.
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch (e) {
        if (!stopped) setError(cameraError(e));
        return;
      }
      if (stopped) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        // iOS иногда отказывает в автозапуске — кадры всё равно идут, читаем дальше.
      }
      detector = await makeNativeDetector(read.current.formats);
      if (stopped) return;
      setLive(true);
      timer = setInterval(() => void tick(), SCAN_INTERVAL_MS);
    };

    void start();
    return release;
  }, []);

  return (
    <div className="fixed inset-0 z-[80] bg-black flex flex-col" role="dialog" aria-modal="true" aria-label={labels.title}>
      <div className="relative flex-1 overflow-hidden">
        {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
        <video ref={videoRef} playsInline muted autoPlay className="absolute inset-0 w-full h-full object-cover" />
        {live ? (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div
              className={
                frameClassName ??
                "w-[82%] max-w-[520px] h-[34%] border-2 border-accent/80 rounded-lg shadow-[0_0_0_100vmax_rgba(0,0,0,0.45)]"
              }
            />
          </div>
        ) : null}
        <p
          className="absolute start-0 end-0 top-0 px-4 py-3 text-white text-sm bg-black/50"
          style={{ paddingTop: "calc(env(safe-area-inset-top) + 0.75rem)" }}
        >
          {error ? labels.error(error) : labels.title}
        </p>
      </div>
      <div className="p-4 bg-black text-white space-y-3" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 1rem)" }}>
        <p className="text-[12px] text-white/70">{error ? labels.manual : labels.hint}</p>
        <button type="button" onClick={onClose} className="w-full h-12 rounded-md border border-white/40 text-sm font-medium">
          {labels.cancel}
        </button>
      </div>
    </div>
  );
}
