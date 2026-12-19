"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { QUIET_ZONE, qrDrawing } from "@/lib/qr-draw";
import { type BrandQr, BRAND_QR_PLAIN } from "@/lib/brand-qr";
import { brandQrDrawing } from "@/lib/brand-qr-draw";

/**
 * Символ QR, нарисованный нами: тёмное на светлом при любой теме — читатели ждут
 * именно этого и половина другого не читает. Поэтому фон `#fff` взят прямо, а не
 * цветом темы, и тёмный цвет принимается только с проверенным контрастом
 * (`parseBrandQr`).
 *
 * Фирменный вид приходит сюда настройкой предприятия (слайс HD) — второго компонента
 * рисования QR в проекте нет: он разошёлся бы с первым (болезнь AU).
 */
export function QrCodeSvg({
  text,
  label,
  size = 220,
  brand,
}: {
  text: string;
  label: string;
  size?: number;
  brand?: BrandQr;
}) {
  const b = brand ?? BRAND_QR_PLAIN;
  const drawing = useMemo(() => brandQrDrawing(text, b), [text, b]);
  if (!drawing) return null;
  const logo = drawing.logo;
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${drawing.side} ${drawing.side}`}
      shapeRendering="crispEdges"
      data-text={text}
      data-qr-level={drawing.level}
    >
      <rect width={drawing.side} height={drawing.side} fill="#fff" />
      <path d={drawing.body} fill={b.color} />
      {drawing.corners ? <path d={drawing.corners} fill={b.cornerColor ?? b.color} /> : null}
      {logo && b.logoUrl ? (
        <image
          href={b.logoUrl}
          x={logo.x + logo.pad}
          y={logo.y + logo.pad}
          width={logo.side - logo.pad * 2}
          height={logo.side - logo.pad * 2}
          preserveAspectRatio="xMidYMid meet"
        />
      ) : null}
    </svg>
  );
}

/**
 * Кнопка «QR-код» у ссылки приглашения: человек стоит рядом, и показать ему экран
 * быстрее, чем переслать.
 *
 * Своего сканера в приложении нет и не нужно: QR читает **штатная камера** телефона
 * — наводишь, и открывается страница приглашения. Наш разбор кадра (слайс BB-2)
 * умеет штрихкоды товара, а не QR, и заводить второй читатель ради того, что
 * телефон делает сам, незачем.
 *
 * Символ не вместил ссылку — кнопки нет вовсе: пустая кнопка хуже её отсутствия
 * (правило BI). Такого не случается при наших длинах, но это и проверено.
 */
export function QrButton({
  text,
  className,
  panelClassName,
  brand,
}: {
  text: string;
  className: string;
  panelClassName?: string;
  /** Фирменный вид предприятия (слайс HD); нет настройки — обычный чёрный код. */
  brand?: BrandQr;
}) {
  const t = useTranslations("common.qr");
  const [open, setOpen] = useState(false);
  const drawable = useMemo(() => qrDrawing(text) !== null, [text]);
  if (!drawable) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={className}
      >
        {t("show")}
      </button>
      {open ? (
        <div
          className={`w-full basis-full rounded-[14px] border border-hairline p-3 ${panelClassName ?? "bg-card"}`}
        >
          <div className="flex justify-center">
            <div className="rounded-[12px] bg-white p-2">
              <QrCodeSvg text={text} label={t("label")} brand={brand} />
            </div>
          </div>
          {brand?.caption ? (
            <p className="mt-2 text-center text-[12px] font-semibold leading-snug text-foreground">{brand.caption}</p>
          ) : null}
          <p className="mt-2 text-center text-[12px] leading-snug text-muted">{t("hint")}</p>
          <p className="mt-1 break-all text-center text-[10.5px] leading-snug text-muted">{text}</p>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="mt-2 min-h-11 w-full rounded-[12px] border border-hairline px-3 text-[12px] text-muted hover:border-accent"
          >
            {t("close")}
          </button>
        </div>
      ) : null}
    </>
  );
}

export { QUIET_ZONE };
