import { NextResponse } from "next/server";
import { parseBbox } from "@/lib/crypto-map";
import { pinsFromServices, readServicesInBbox } from "@/lib/specialists/service-read";
import { parseSkillFilter } from "@/lib/specialists/skills";
import type { MapSpecialist } from "@/lib/specialists/map";

export const dynamic = "force-dynamic";

/**
 * Специалисты в кадре карты (слайс DB, перестроен в GF) — **отдельный фид**, а не
 * строка в фиде точек.
 *
 * Своя дверь по двум причинам. Специалист не точка приёма: у него зона выезда, а не
 * адрес, и фильтры фида точек (монета страницы, товар на полке, интересы маршрута)
 * к нему не применяются ни одним правилом. И ответ фида точек рисует карту: в кадре
 * бывает двести точек, и чужие поля у каждой раздули бы его на пустом месте
 * (тот же разбор, которым BY увёл карточку предприятия в свой запрос).
 *
 * С слайса GF на карту выводит **направление**, а не человек: зона, радиус, график
 * и «свободен сейчас» принадлежат ему. Направления с одинаковыми координатами у
 * одного человека схлопываются в одну булавку — место одно (CU, DN).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const bbox = parseBbox(url.searchParams.get("bbox"));
  if (!bbox) return NextResponse.json({ error: "invalid bbox" }, { status: 400 });
  // Отбор по профессии (слайс DC). Выдуманный ключ — это «без отбора», а не
  // пустая карта: ссылку правят руками, и 400 тут ничего бы не улучшил.
  const skill = parseSkillFilter(url.searchParams.get("skill"));
  try {
    const pins = pinsFromServices(await readServicesInBbox(bbox, new Date(), skill));
    const specialists: MapSpecialist[] = pins.map((pin) => ({
      username: pin.username,
      name: pin.name,
      avatarUrl: pin.avatarUrl,
      // Профессии этой точки — её направлений, а не всего человека: метка
      // отвечает за то, что с неё выезжает.
      skills: [...new Set(pin.services.map((s) => s.skill))],
      headline: pin.services.map((s) => s.title).filter(Boolean)[0] ?? null,
      lat: pin.lat,
      lon: pin.lon,
      radiusKm: pin.radiusKm,
    }));
    return NextResponse.json({ specialists });
  } catch {
    // Сбой чтения — карта без специалистов, а не сломанная карта: точки приёма
    // от нашего отдельного фида не зависят.
    return NextResponse.json({ specialists: [] });
  }
}
