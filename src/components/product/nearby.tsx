"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { CARD_ACTION, CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { PlaceMap } from "@/components/map/place-map";
import { distanceParts, withDistance, type NearbyPlace } from "@/lib/products/nearby";
import { countryName } from "@/lib/countries";
import { StockLine } from "@/components/product/stock-line";

/**
 * Блок 5 карточки покупателя (ТЗ WPP, раздел 10): «где есть рядом» — список и
 * мини-карта предложений с расстоянием и наличием, кнопка «Маршрут».
 *
 * Расстояние считает **браузер и только по разрешению человека**: координат покупателя
 * мы не храним нигде и не станем (решение BG). Не дал разрешения — список стоит как
 * был, и это не поломка, а честное состояние.
 *
 * «Маршрут» ведёт в навигатор на саму точку, где маршрут и строится: свой второй расчёт
 * маршрута на странице товара означал бы двух авторов одного числа (правило BI).
 */
export function Nearby({
  places,
  locale,
  slug,
}: {
  places: NearbyPlace[];
  locale: string;
  slug: string;
}) {
  const t = useTranslations("products.nearby");
  const tw = useTranslations("products.whereToBuy");
  const [rows, setRows] = useState<NearbyPlace[]>(places);
  const [state, setState] = useState<"idle" | "locating" | "done" | "denied">("idle");

  if (places.length === 0) return null;

  function locate() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setState("denied");
      return;
    }
    setState("locating");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setRows(withDistance(places, { lat: pos.coords.latitude, lon: pos.coords.longitude }));
        setState("done");
      },
      () => setState("denied"),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  }

  return (
    <section id="nearby" className={`${CARD_PANEL} scroll-mt-24`}>
      <p className={CARD_HEADING}>{t("heading")}</p>

      <PlaceMap
        label={t("mapLabel")}
        pins={places.map((p) => ({ lat: p.lat, lon: p.lon, label: p.name }))}
        className="mb-3 aspect-[16/10] w-full overflow-hidden rounded-[18px] border border-hairline bg-bg-tint"
      />

      <ul className="flex flex-col gap-2">
        {rows.map((p) => (
          <li key={p.key} className="rounded-[14px] border border-hairline p-3">
            <p className="text-[13px] font-semibold leading-tight">{p.name}</p>
            <p className="mt-0.5 text-[12px] text-muted">
              {[p.city, p.countryCode ? countryName(p.countryCode) : null].filter(Boolean).join(", ")}
              {p.sellerName ? ` · ${p.sellerName}` : ""}
            </p>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px]">
              {p.meters !== null ? (
                <span className="num font-semibold">
                  {t(distanceParts(p.meters).unit === "m" ? "meters" : "km", {
                    value: distanceParts(p.meters).value,
                  })}
                </span>
              ) : null}
              {/* Наличие у этого места — числом или полосой, как разрешил продавец (EX). */}
              <StockLine stock={p.stock} unit={p.unit} className="text-muted" tag="span" />
            </p>
            {p.pointId ? (
              <Link href={`/${locale}/crypto-map?point=${p.pointId}`} className={`${CARD_ACTION} mt-2`}>
                {t("route")}
              </Link>
            ) : null}
          </li>
        ))}
      </ul>

      <div className="mt-3">
        {state === "done" ? null : (
          <button type="button" onClick={locate} disabled={state === "locating"} className={CARD_ACTION}>
            {state === "locating" ? t("locating") : t("showDistance")}
          </button>
        )}
        {state === "denied" ? <p className="mt-2 text-[12px] text-muted">{t("denied")}</p> : null}
      </div>

      <p className="mt-3 text-center text-[12px]">
        <Link href={`/${locale}/crypto-map?product=${slug}`} className="text-accent">
          {tw("openMap")}
        </Link>
      </p>
    </section>
  );
}
