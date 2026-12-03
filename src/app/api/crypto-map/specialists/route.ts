import { NextResponse } from "next/server";
import { parseBbox } from "@/lib/crypto-map";
import { readSpecialistsInBbox } from "@/lib/specialists/read";
import { parseSkillFilter } from "@/lib/specialists/directory";
import type { MapSpecialist } from "@/lib/specialists/map";

export const dynamic = "force-dynamic";

/**
 * Специалисты в кадре карты (слайс DB) — **отдельный фид**, а не строка в фиде точек.
 *
 * Своя дверь по двум причинам. Специалист не точка приёма: у него зона выезда, а не
 * адрес, и фильтры фида точек (монета страницы, товар на полке, интересы маршрута)
 * к нему не применяются ни одним правилом. И ответ фида точек рисует карту: в кадре
 * бывает двести точек, и чужие поля у каждой раздули бы его на пустом месте
 * (тот же разбор, которым BY увёл карточку предприятия в свой запрос).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const bbox = parseBbox(url.searchParams.get("bbox"));
  if (!bbox) return NextResponse.json({ error: "invalid bbox" }, { status: 400 });
  // Отбор по профессии (слайс DC). Выдуманный ключ — это «без отбора», а не
  // пустая карта: ссылку правят руками, и 400 тут ничего бы не улучшил.
  const skill = parseSkillFilter(url.searchParams.get("skill"));
  try {
    const cards = await readSpecialistsInBbox(bbox, new Date(), skill);
    const specialists: MapSpecialist[] = cards.flatMap((c) =>
      c.zoneLat === null || c.zoneLon === null
        ? []
        : [
            {
              username: c.username,
              name: c.displayName,
              avatarUrl: c.avatarUrl,
              skills: c.skills,
              headline: c.headline,
              lat: c.zoneLat,
              lon: c.zoneLon,
              radiusKm: c.radiusKm,
            },
          ],
    );
    return NextResponse.json({ specialists });
  } catch {
    // Сбой чтения — карта без специалистов, а не сломанная карта: точки приёма
    // от нашего отдельного фида не зависят.
    return NextResponse.json({ specialists: [] });
  }
}
