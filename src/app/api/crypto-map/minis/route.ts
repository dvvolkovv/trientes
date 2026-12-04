import { NextResponse } from "next/server";
import { parseBbox } from "@/lib/crypto-map";
import { readMinisInBbox } from "@/lib/mini/read";
import type { MapMini } from "@/lib/mini/map";

export const dynamic = "force-dynamic";

/**
 * Мини-паспорта в кадре карты (слайс DN) — **свой фид**, а не строка в фиде точек.
 *
 * Разбор дословно тот же, которым DB увёл специалистов в отдельную дверь: у объявления
 * зона жизни, а не адрес, фильтры фида точек (монета страницы, товар на полке, интересы
 * маршрута) к нему не применяются ни одним правилом, и ответ фида точек рисует карту — в
 * кадре бывает двести точек, и чужие поля у каждой раздули бы его на пустом месте.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const bbox = parseBbox(url.searchParams.get("bbox"));
  if (!bbox) return NextResponse.json({ error: "invalid bbox" }, { status: 400 });
  try {
    const rows = await readMinisInBbox(bbox);
    const minis: MapMini[] = rows.flatMap((r) =>
      r.zoneLat === null || r.zoneLon === null
        ? []
        : [
            {
              id: r.id,
              title: r.title,
              photoUrl: r.photos[0] ?? null,
              // Цену складывает сервер: «договорная» это отсутствие числа, а не ноль,
              // и решать это в браузере значило бы держать правило в двух местах.
              priceLabel:
                r.price !== null
                  ? `${r.price.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${r.currency}`
                  : null,
              lat: r.zoneLat,
              lon: r.zoneLon,
              radiusKm: r.radiusKm,
            },
          ],
    );
    return NextResponse.json({ minis });
  } catch {
    // Сбой чтения — карта без объявлений, а не сломанная карта: точки приёма от нашего
    // отдельного фида не зависят (дословно решение DB).
    return NextResponse.json({ minis: [] });
  }
}
