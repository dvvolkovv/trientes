"use client";

import { useEffect, useRef, useState } from "react";
import { type Map as MlMap, Marker, type GeoJSONSource } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "@/lib/maplibre-worker";
import { useTranslations } from "next-intl";
import { addStaticMapAttribution, MAPLIBRE_ATTRIBUTION_OPTIONS } from "@/lib/maplibre-attribution";
import { tryCreateMap } from "@/lib/maplibre-map";
import { basemapStyle } from "@/lib/basemap";
import { circlePolygon } from "@/lib/specialists/zone-geo";
import { RADIUS_MAX, RADIUS_MIN } from "@/lib/specialists/profile";
import { CARD_ACTION } from "@/lib/company-card-ui";

/**
 * Зона выезда специалиста (слайс DB): центр и радиус.
 *
 * На карте стоит **центр зоны, а не дом**: домашнего адреса мы не спрашиваем
 * вовсе. Поэтому и подпись центра — свободная строка («Фляйшмаркт», «район
 * Жижков»), а не нормализованный адрес геокодера: человек вправе назвать своё
 * место так, как сам его называет.
 *
 * Круг рисуется полигоном по земле (`circlePolygon`), а не кружком-значком:
 * значок меряется пикселями и при смене масштаба обещал бы другой радиус.
 */
type Suggestion = { label: string; title?: string; subtitle?: string; lat: number; lon: number };

export type ZoneValue = {
  zoneLat: number | null;
  zoneLon: number | null;
  zoneLabel: string;
  radiusKm: number;
};

const FALLBACK: [number, number] = [14.4212535, 50.0874654];

export function ZoneField({
  value,
  onChange,
  /**
   * Откуда брать подписи. Поле одно на зону выезда мастера (DB) и зону жизни
   * мини-паспорта (DN) — это одно и то же расстояние по земле, — а слова у них
   * свои: «куда выезжаю» и «где продаю» это разные обещания.
   */
  ns = "cabinetSpecialist.zone",
}: {
  value: ZoneValue;
  onChange: (patch: Partial<ZoneValue>) => void;
  ns?: string;
}) {
  const t = useTranslations(ns);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  // Свежие значения кладём в ссылки эффектом, а не во время отрисовки: карта
  // создаётся один раз и читает их из обработчиков, которые живут дольше кадра.
  useEffect(() => {
    valueRef.current = value;
    onChangeRef.current = onChange;
  }, [value, onChange]);

  const [query, setQuery] = useState("");
  const [list, setList] = useState<Suggestion[]>([]);
  const [status, setStatus] = useState<"idle" | "searching" | "pinned" | "none">("idle");
  const [noMap, setNoMap] = useState(false);

  function drawCircle(map: MlMap) {
    const v = valueRef.current;
    const src = map.getSource("pro-zone") as GeoJSONSource | undefined;
    if (!src) return;
    const empty = { type: "FeatureCollection" as const, features: [] };
    if (v.zoneLat === null || v.zoneLon === null) {
      src.setData(empty);
      return;
    }
    src.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: { type: "Polygon", coordinates: [circlePolygon(v.zoneLat, v.zoneLon, v.radiusKm)] },
        },
      ],
    });
  }

  function placePin(map: MlMap, lon: number, lat: number, fly = true) {
    if (markerRef.current) markerRef.current.setLngLat([lon, lat]);
    else {
      const mk = new Marker({ color: "#FE5C04", draggable: true }).setLngLat([lon, lat]).addTo(map);
      mk.on("dragend", () => {
        const l = mk.getLngLat();
        onChangeRef.current({ zoneLat: l.lat, zoneLon: l.lng });
        setStatus("pinned");
      });
      markerRef.current = mk;
    }
    if (fly) map.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 11), duration: 400 });
  }

  useEffect(() => {
    if (!boxRef.current) return;
    const v = valueRef.current;
    const map = tryCreateMap({
      container: boxRef.current,
      style: basemapStyle(),
      center: v.zoneLat !== null && v.zoneLon !== null ? [v.zoneLon, v.zoneLat] : FALLBACK,
      zoom: v.zoneLat !== null ? 11 : 9,
      ...MAPLIBRE_ATTRIBUTION_OPTIONS,
    });
    if (!map) {
      // Нет WebGL2 — карты нет, но зона остаётся: центр ищется словами, а
      // радиус двигается ползунком (тот же запасной путь, что в форме точки).
      setNoMap(true);
      return;
    }
    addStaticMapAttribution(map);
    mapRef.current = map;
    map.on("click", (e) => {
      onChangeRef.current({ zoneLat: e.lngLat.lat, zoneLon: e.lngLat.lng });
      placePin(map, e.lngLat.lng, e.lngLat.lat, false);
      setStatus("pinned");
      setList([]);
    });
    map.once("load", () => {
      map.addSource("pro-zone", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "pro-zone-fill",
        type: "fill",
        source: "pro-zone",
        paint: { "fill-color": "#FE5C04", "fill-opacity": 0.12 },
      });
      map.addLayer({
        id: "pro-zone-line",
        type: "line",
        source: "pro-zone",
        paint: { "line-color": "#FE5C04", "line-width": 1.6, "line-opacity": 0.8 },
      });
      const cur = valueRef.current;
      if (cur.zoneLat !== null && cur.zoneLon !== null) placePin(map, cur.zoneLon, cur.zoneLat, false);
      drawCircle(map);
    });
    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // Карта создаётся один раз: пересоздание на каждое движение булавки теряло бы
    // масштаб, выбранный человеком.
  }, []);

  // Круг следует и за булавкой, и за ползунком: радиус без видимого круга —
  // число ни о чём.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getSource("pro-zone")) return;
    drawCircle(map);
    if (value.zoneLat !== null && value.zoneLon !== null) placePin(map, value.zoneLon, value.zoneLat, false);
  }, [value.zoneLat, value.zoneLon, value.radiusKm]);

  async function search() {
    const q = query.trim();
    if (q.length < 2) return;
    setStatus("searching");
    try {
      const r = await fetch(`/api/crypto-map/geocode?q=${encodeURIComponent(q)}`, {
        signal: AbortSignal.timeout(9000),
      });
      const j = (await r.json()) as { results?: Suggestion[] };
      const found = (j.results ?? []).filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lon)).slice(0, 5);
      if (found.length === 0) {
        setStatus("none");
        setList([]);
        return;
      }
      // Ставим метку на первое найденное сразу (правило CD: «ничего не
      // происходит» и было тем, что человек видел), список оставляем открытым.
      const first = found[0]!;
      onChange({ zoneLat: first.lat, zoneLon: first.lon });
      const map = mapRef.current;
      if (map) placePin(map, first.lon, first.lat);
      setList(found.length > 1 ? found : []);
      setStatus("pinned");
    } catch {
      setStatus("none");
    }
  }

  function here() {
    if (typeof navigator === "undefined" || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onChange({ zoneLat: pos.coords.latitude, zoneLon: pos.coords.longitude });
        const map = mapRef.current;
        if (map) placePin(map, pos.coords.longitude, pos.coords.latitude);
        setStatus("pinned");
      },
      () => setStatus("none"),
      { enableHighAccuracy: false, timeout: 8000 },
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void search();
            }
          }}
          placeholder={t("searchPlaceholder")}
          className="h-12 w-full rounded-[14px] border border-hairline bg-bg-tint px-3 text-base"
        />
        <button type="button" onClick={() => void search()} className={CARD_ACTION}>
          {t("search")}
        </button>
        <button type="button" onClick={here} className={CARD_ACTION}>
          {t("here")}
        </button>
      </div>

      {list.length > 0 && (
        <div className="grid gap-2">
          {list.map((s) => (
            <button
              key={`${s.lat},${s.lon},${s.label}`}
              type="button"
              onClick={() => {
                onChange({ zoneLat: s.lat, zoneLon: s.lon });
                const map = mapRef.current;
                if (map) placePin(map, s.lon, s.lat);
                setList([]);
                setStatus("pinned");
              }}
              className="flex min-h-12 w-full flex-col justify-center rounded-[14px] border border-hairline bg-card-alt px-3 py-2 text-start"
            >
              <span className="text-[13px] font-semibold">{s.title ?? s.label}</span>
              {s.subtitle && <span className="text-[12px] text-muted">{s.subtitle}</span>}
            </button>
          ))}
        </div>
      )}

      <p className="text-[12.5px] font-semibold text-muted-strong">
        {status === "searching" && t("statusSearching")}
        {status === "pinned" && t("statusPinned")}
        {status === "none" && t("statusNone")}
        {status === "idle" &&
          (value.zoneLat === null ? t("statusEmpty") : t("statusPinned"))}
      </p>

      {noMap ? (
        <p className="text-[12.5px] text-muted">{t("noMap")}</p>
      ) : (
        <div ref={boxRef} className="h-[260px] w-full overflow-hidden rounded-[18px] border border-hairline" />
      )}

      <label className="block">
        <span className="mb-1 flex items-center justify-between text-[12px] uppercase tracking-[0.14em] text-muted">
          <span>{t("radius")}</span>
          <span className="num text-[13px] text-foreground">{t("radiusValue", { km: value.radiusKm })}</span>
        </span>
        <input
          type="range"
          min={RADIUS_MIN}
          max={RADIUS_MAX}
          value={value.radiusKm}
          onChange={(e) => onChange({ radiusKm: Number(e.target.value) })}
          className="w-full"
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-[12px] uppercase tracking-[0.14em] text-muted">{t("label")}</span>
        <input
          value={value.zoneLabel}
          onChange={(e) => onChange({ zoneLabel: e.target.value })}
          placeholder={t("labelPlaceholder")}
          className="h-12 w-full rounded-[14px] border border-hairline bg-bg-tint px-3 text-base"
        />
      </label>
      <p className="text-[12px] text-muted">{t("hint")}</p>
    </div>
  );
}
