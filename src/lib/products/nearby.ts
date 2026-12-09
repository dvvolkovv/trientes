/**
 * «Где есть рядом» (ТЗ WPP, раздел 10, блок 5), слайс DS.
 *
 * Чистый модуль: сбор мест из предложений, расстояние и порядок. Расстояние считает
 * **браузер по разрешению человека** — координат покупателя мы не храним нигде и не
 * станем (решение BG), поэтому функция принимает точку отсчёта, а не ищет её.
 */
import { haversineMeters } from "@/lib/route-geometry";
import type { SellerOffer } from "@/lib/products/offers-read";
import { mergeStockViews, type StockView } from "@/lib/products/stock-visibility";

export type NearbyPlace = {
  key: string;
  pointId: string | null;
  name: string;
  city: string | null;
  countryCode: string | null;
  lat: number;
  lon: number;
  /** Наличие, а не число (решение BC). У услуги — `null`: полки у неё нет. */
  inStock: boolean | null;
  /** То же наличие словами продавца (слайс EX): число, полоса или «не раскрывает». */
  stock: StockView;
  /** Единица предложения: точное число без неё читается как «осталось 7» неизвестно чего. */
  unit: string;
  sellerId: string;
  sellerName: string;
  /** Расстояние от покупателя; `null`, пока он не дал разрешения. */
  meters: number | null;
};

/**
 * Места с координатами: без них ни расстояния, ни булавки, ни маршрута — то есть в этом
 * блоке им делать нечего (адрес такого продавца остаётся в «Где взять»).
 *
 * Одна точка у одного продавца — одна строка: товар лежит на двух полках одной точки
 * чаще, чем кажется, и две одинаковые строки читались бы как два места. Наличие при
 * склейке побеждает: есть хоть на одной полке — значит в этом месте есть.
 */
export function nearbyPlaces(offers: SellerOffer[]): NearbyPlace[] {
  const byKey = new Map<string, NearbyPlace>();
  for (const offer of offers) {
    for (const place of offer.places) {
      if (place.lat === null || place.lon === null) continue;
      const key = `${offer.companyId}:${place.pointId ?? `${place.lat},${place.lon}`}`;
      const prev = byKey.get(key);
      if (prev) {
        if (place.inStock === true) prev.inStock = true;
        prev.stock = mergeStockViews(prev.stock, place.stock);
        continue;
      }
      byKey.set(key, {
        key,
        pointId: place.pointId,
        name: place.name,
        city: place.city,
        countryCode: place.countryCode,
        lat: place.lat,
        lon: place.lon,
        inStock: place.inStock,
        stock: place.stock,
        unit: offer.unit,
        sellerId: offer.companyId,
        sellerName: offer.companyName,
        meters: null,
      });
    }
  }
  return [...byKey.values()];
}

/** Расстояния и порядок по ним. Порядок устойчивый: равные остаются как были. */
export function withDistance(places: NearbyPlace[], from: { lat: number; lon: number }): NearbyPlace[] {
  return places
    .map((p, i) => ({ p: { ...p, meters: haversineMeters([from.lon, from.lat], [p.lon, p.lat]) }, i }))
    .sort((a, b) => (a.p.meters! - b.p.meters!) || a.i - b.i)
    .map((r) => r.p);
}

/**
 * Расстояние словами: метры до километра, затем километры с десятой долей до десяти и
 * целые дальше. Вторая цифра у сорока километров означала бы точность, которой у
 * геолокации телефона нет.
 */
export function distanceParts(meters: number): { unit: "m" | "km"; value: number } {
  // Ближе десяти метров всё равно «10 м»: точности в единицы метров у геолокации
  // телефона нет, а «0 м» — не расстояние.
  if (meters < 1000) return { unit: "m", value: Math.max(10, Math.round(meters / 10) * 10) };
  const km = meters / 1000;
  return { unit: "km", value: km < 10 ? Math.round(km * 10) / 10 : Math.round(km) };
}
