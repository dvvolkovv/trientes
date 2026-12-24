/**
 * Страна (и город) по координатам — для кнопки «рядом со мной» в каталоге
 * (слайс FW) и шага «Где вы» мастера карточки (слайс IL).
 *
 * Координаты приходят из браузера **по разрешению человека** и никуда не пишутся: наружу
 * уходит только код страны. Обратный геокодер — тот же Nominatim, которым слайс CD ищет
 * место материала; свой срок обязателен (правило BH), а молчание службы — это «не знаем»,
 * а не поломка страницы.
 */
import { NextResponse } from "next/server";
import { isCountryCode } from "@/lib/export-control/rules";

export const dynamic = "force-dynamic";

const TIMEOUT_MS = 6000;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const lat = Number(url.searchParams.get("lat"));
  const lon = Number(url.searchParams.get("lon"));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return NextResponse.json({ country: null, reason: "bad_coords" }, { status: 400 });
  }
  // Язык названия города — язык страницы: «Вена», а не «Wien» на русском экране.
  const langRaw = url.searchParams.get("lang") ?? "";
  const lang = /^[a-z]{2}(-[A-Za-z]{2})?$/.test(langRaw) ? `&accept-language=${langRaw}` : "";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&lat=${lat}&lon=${lon}${lang}`,
      { signal: ctrl.signal, headers: { "user-agent": "trientes.org/1.0 (catalog scope)" } },
    );
    if (!res.ok) return NextResponse.json({ country: null, reason: "service_silent" });
    const data = (await res.json()) as {
      address?: { country_code?: string; city?: string; town?: string; village?: string; municipality?: string };
    };
    const code = (data.address?.country_code ?? "").toUpperCase();
    // Город — подсказка мастеру карточки (слайс IL): человек видит его в поле и
    // правит сам, координаты при этом никуда не пишутся.
    const a = data.address ?? {};
    const city = (a.city ?? a.town ?? a.village ?? a.municipality ?? "").slice(0, 120) || null;
    return NextResponse.json({ country: isCountryCode(code) ? code : null, city });
  } catch {
    return NextResponse.json({ country: null, reason: "service_silent" });
  } finally {
    clearTimeout(timer);
  }
}
