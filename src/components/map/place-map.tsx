"use client";

import { useEffect, useRef, useState } from "react";
import { LngLatBounds, type Map as MlMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "@/lib/maplibre-worker";
import { addStaticMapAttribution, MAPLIBRE_ATTRIBUTION_OPTIONS } from "@/lib/maplibre-attribution";
import { tryCreateMap } from "@/lib/maplibre-map";
import { basemapStyle } from "@/lib/basemap";
import { buildLogoMarkerElement } from "@/lib/logo-marker";

/**
 * Мини-карта показа: одна или несколько булавок на той же подложке, что навигатор, без
 * выбора и без фильтров.
 *
 * Родилась местом рекламного материала (слайс BZ): объект рекламы в фид карты не
 * попадает (карта обещает «здесь принимают монеты»), поэтому булавку рисуем сами. В
 * слайсе DS тот же показ понадобился карточке товара — «список и мини-карта
 * предложений» (ТЗ WPP 10, блок 5), — и компонент принял список точек и переехал в
 * нейтральный каталог: второй модуль карты под тот же показ разошёлся бы с первым
 * (болезнь списка локалей, уборка AU).
 *
 * Знак предприятия на булавке — просьба владельца 23 ноября: место без знака не
 * говорит, чьё оно. Знака нет — остаётся обычная оранжевая булавка.
 *
 * Нет WebGL2 — карты нет, и это не поломка страницы: адрес, список и кнопка «открыть
 * на карте» остаются (тот же запасной путь, что в форме точки).
 */
export type MapPin = {
  lat: number;
  lon: number;
  label: string;
  logoUrl?: string | null;
};

export function PlaceMap({
  lat,
  lon,
  label,
  logoUrl = null,
  pins,
  path = false,
  className,
}: {
  lat?: number;
  lon?: number;
  label: string;
  logoUrl?: string | null;
  /** Несколько булавок; камера встаёт по их прямоугольнику. */
  pins?: MapPin[];
  /** Соединить булавки линией по порядку списка — дорожка летописи (слайс JH). */
  path?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [failed, setFailed] = useState(false);
  const list: MapPin[] =
    pins && pins.length > 0
      ? pins
      : lat !== undefined && lon !== undefined
        ? [{ lat, lon, label, logoUrl }]
        : [];
  // Список приходит новым массивом на каждую отрисовку: в зависимости эффекта идёт его
  // слепок строкой, иначе карта пересоздавалась бы без причины.
  const key = list.map((p) => `${p.lat},${p.lon},${p.logoUrl ?? ""}`).join("|");

  useEffect(() => {
    if (!ref.current || list.length === 0) return;
    const first = list[0];
    const map = tryCreateMap({
      container: ref.current,
      style: basemapStyle(),
      center: [first.lon, first.lat],
      zoom: 15,
      ...MAPLIBRE_ATTRIBUTION_OPTIONS,
    });
    if (!map) {
      setFailed(true);
      return;
    }
    addStaticMapAttribution(map);
    mapRef.current = map;
    for (const pin of list) {
      if (pin.logoUrl) {
        const { el, img } = buildLogoMarkerElement({
          logoUrl: pin.logoUrl,
          label: pin.label,
          ringColor: "#FE5C04",
        });
        const mk = new Marker({ element: el, anchor: "center" }).setLngLat([pin.lon, pin.lat]).addTo(map);
        // Битый знак булавку не отменяет: место остаётся отмеченным обычной.
        img?.addEventListener("error", () => {
          mk.remove();
          new Marker({ color: "#FE5C04" }).setLngLat([pin.lon, pin.lat]).addTo(map);
        });
      } else {
        new Marker({ color: "#FE5C04" }).setLngLat([pin.lon, pin.lat]).addTo(map);
      }
    }
    if (path && list.length > 1) {
      map.on("load", () => {
        map.addSource("trn-path", {
          type: "geojson",
          data: {
            type: "Feature",
            properties: {},
            geometry: { type: "LineString", coordinates: list.map((p) => [p.lon, p.lat]) },
          },
        });
        map.addLayer({
          id: "trn-path",
          type: "line",
          source: "trn-path",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: { "line-color": "#FE5C04", "line-width": 3, "line-opacity": 0.8 },
        });
      });
    }
    if (list.length > 1) {
      const bounds = new LngLatBounds([first.lon, first.lat], [first.lon, first.lat]);
      for (const pin of list) bounds.extend([pin.lon, pin.lat]);
      map.fitBounds(bounds, { padding: 48, maxZoom: 15, animate: false });
    }
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, path]);

  if (failed || list.length === 0) return null;

  return (
    <div
      ref={ref}
      aria-label={label}
      className={className ?? "aspect-[16/10] w-full overflow-hidden rounded-[18px] border border-hairline bg-bg-tint"}
    />
  );
}
