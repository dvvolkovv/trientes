/**
 * Зона выезда кругом на карте (слайс DB).
 *
 * Круг рисуется полигоном, а не кружком-значком: значок меряется пикселями и при
 * смене масштаба обещал бы то пять километров, то пятьдесят, — а зона это
 * расстояние по земле. Чистая функция, потому что её читают и форма в кабинете,
 * и карточка, и тест.
 */

/** Сколько вершин у круга: на глаз шестидесяти хватает, дальше это только байты. */
const STEPS = 60;

const EARTH_KM = 6371;

export function circlePolygon(
  lat: number,
  lon: number,
  radiusKm: number,
): [number, number][] {
  const latRad = (lat * Math.PI) / 180;
  // Градус широты — величина постоянная; градус долготы сужается к полюсам, и без
  // косинуса зона у Осло была бы заметно шире своего радиуса.
  const dLat = (radiusKm / EARTH_KM) * (180 / Math.PI);
  const cos = Math.cos(latRad);
  const dLon = Math.abs(cos) < 1e-6 ? 180 : dLat / cos;
  const ring: [number, number][] = [];
  for (let i = 0; i <= STEPS; i += 1) {
    const angle = (i / STEPS) * Math.PI * 2;
    ring.push([lon + dLon * Math.cos(angle), lat + dLat * Math.sin(angle)]);
  }
  return ring;
}

/** Прямоугольник зоны: с него карта и открывается, чтобы круг был виден целиком. */
export function zoneBounds(
  lat: number,
  lon: number,
  radiusKm: number,
): { minLon: number; minLat: number; maxLon: number; maxLat: number } {
  const ring = circlePolygon(lat, lon, radiusKm);
  const lats = ring.map((p) => p[1]);
  const lons = ring.map((p) => p[0]);
  return {
    minLon: Math.min(...lons),
    minLat: Math.min(...lats),
    maxLon: Math.max(...lons),
    maxLat: Math.max(...lats),
  };
}
