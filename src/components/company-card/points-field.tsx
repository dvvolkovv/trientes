"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { CardOpenBadge } from "@/components/company-card/open-badge";
import { layoutPointsField, type FieldPoint } from "@/lib/points-field";
import { merchantCategory } from "@/lib/merchant-categories";
import { CardIcon } from "@/components/company-card/icons";
import type { CardPoint } from "@/lib/company-card/view";

/**
 * Поле точек приёма: шарики по миру и подписи городов (ТЗ от 29.11.2026, § 7).
 *
 * Жалоба владельца: раздел был простым списком и «оформлен слабо» — по нему не
 * видно сети. Поле отвечает на вопрос «где эта сеть есть» и растёт само: место
 * шарика считается из координат точки (`projectToField`), поэтому новая точка
 * появляется новым шариком без единой правки.
 *
 * Это **схема, а не карта**: границ, масштаба и улиц у неё нет, и навигации от
 * неё не ждут — нажатие на шарик открывает адрес с часами и ведёт в настоящий
 * навигатор. Контуры материков нарисованы в той же равнопромежуточной сетке, в
 * которой считается место шарика: у места на поле один автор.
 */
export function CompanyPointsField({
  points,
  locale,
  title,
}: {
  points: CardPoint[];
  locale: string;
  /**
   * Заголовок поля. `null` — поле встроено в чужой раздел («Где мы» на витрине
   * предприятия): своего заголовка и своей рамки у него тогда нет, иначе на
   * экране панель внутри панели и счётчик точек дважды.
   */
  title: string | null;
}) {
  const t = useTranslations("companyPublic");
  const tb = useTranslations("business");
  const [openId, setOpenId] = useState<string | null>(null);
  const mappable = points.filter((p): p is CardPoint & { lat: number; lon: number } =>
    p.lat !== null && p.lon !== null);
  if (mappable.length === 0) return null;

  const placed = layoutPointsField(
    mappable.map<FieldPoint>((p) => ({
      id: p.id,
      label: p.city ?? p.name,
      lat: p.lat,
      lon: p.lon,
    })),
  );
  const cities = new Set(mappable.map((p) => p.city ?? p.name));
  const open = openId ? mappable.find((p) => p.id === openId) ?? null : null;
  const openCategory = merchantCategory(open?.categoryKey ?? null);

  return (
    <section className={title === null ? "" : CARD_PANEL}>
      {title === null ? null : (
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className={`${CARD_HEADING} mb-0`}>{title}</h2>
          <span className="rounded-full border border-hairline bg-bg-tint px-2.5 py-1 text-[11.5px] text-muted">
            {t("pointsCount", { points: mappable.length, cities: cities.size })}
          </span>
        </div>
      )}

      <div className="relative overflow-hidden rounded-[18px] border border-hairline bg-[#121118]">
        <svg viewBox="0 0 100 50" className="block w-full" aria-hidden role="presentation">
          <defs>
            <pattern id="pf-dots" width="1.6" height="1.6" patternUnits="userSpaceOnUse">
              <circle cx="0.8" cy="0.8" r="0.4" fill="#504e60" />
            </pattern>
          </defs>
          <g fill="url(#pf-dots)">
            {/* Схематичные материки в равнопромежуточной сетке: узнаваемые
                очертания без границ и подписей — это фон для шариков сети. */}
            <path d="M8 10 L26 7 L33 10 L31 15 L26 16 L24 21 L20 26 L16 22 L14 16 L9 14 Z" />
            <path d="M20 27 L24 24 L27 28 L25 31 L22 30 Z" />
            <path d="M28 32 L33 30 L36 34 L34 41 L30 47 L27 42 L26 36 Z" />
            <path d="M45 12 L54 10 L58 13 L56 17 L50 19 L46 17 Z" />
            <path d="M46 20 L56 19 L60 24 L58 33 L53 40 L49 33 L46 25 Z" />
            <path d="M58 9 L74 6 L86 9 L90 14 L85 19 L76 21 L67 19 L60 15 Z" />
            <path d="M66 21 L72 21 L75 27 L70 30 L66 25 Z" />
            <path d="M86 20 L92 19 L94 23 L89 25 Z" />
            <path d="M80 34 L88 32 L92 36 L88 41 L82 39 Z" />
          </g>
        </svg>

        {placed.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setOpenId(p.id === openId ? null : p.id)}
            aria-label={p.label}
            className="absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: `${p.leftPct}%`, top: `${p.topPct}%` }}
          >
            {/* Шарик 14 px, а палец ловит область вокруг него: сам шарик
                означает место, и раздувать его значило бы врать о точности. */}
            <span className="relative flex h-10 w-10 items-center justify-center">
              <span
                className={`h-3.5 w-3.5 rounded-full border-2 border-white shadow-[0_2px_8px_rgba(0,0,0,.55)] ${
                  p.id === openId ? "bg-white" : "bg-accent"
                }`}
              />
              <span className="absolute inset-0 animate-ping rounded-full bg-accent/25" />
            </span>
            <span
              className={`pointer-events-none absolute top-1/2 whitespace-nowrap rounded-full bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white ${
                p.side === "left" ? "right-[calc(50%+9px)]" : "left-[calc(50%+9px)]"
              } ${p.shift === "up" ? "-translate-y-[150%]" : p.shift === "down" ? "translate-y-[50%]" : "-translate-y-1/2"}`}
            >
              {p.label}
            </span>
          </button>
        ))}
      </div>

      {open ? (
        <div className="mt-3 rounded-[16px] border border-hairline bg-bg-tint p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="truncate text-[15px] font-bold">{open.name}</div>
              <div className="truncate text-[12.5px] text-muted">
                {[open.address, open.city].filter(Boolean).join(" · ") ||
                  (openCategory ? tb(`category.${openCategory.key}`) : "")}
              </div>
            </div>
            {open.hours ? <CardOpenBadge state={open.hours.state} /> : null}
          </div>
          <Link
            href={`/${locale}/crypto-map?point=${open.id}`}
            className="mt-3 flex h-11 items-center justify-center gap-2 rounded-[14px] border border-hairline bg-card px-3 text-[12.5px] font-semibold transition-colors hover:border-accent/60"
          >
            <CardIcon name="pin" />
            {t("openOnMap")}
          </Link>
        </div>
      ) : (
        <p className="mt-3 text-[12px] text-muted">{t("pointsFieldHint")}</p>
      )}
    </section>
  );
}
