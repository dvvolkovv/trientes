/**
 * Цель карты «покажи этого специалиста» (слайс DB): `?pro=<имя-входа>`.
 *
 * Строки в фиде точек у специалиста нет (у него зона, а не адрес), поэтому
 * карточке открываться нечему — но знак на месте стоит, иначе карта встаёт на
 * пустом поле без всякой отметки (ровно та починка, что CD сделал месту
 * рекламного материала).
 *
 * Цель отдаётся и занятому специалисту: ссылку человек сохранил, а «занят» —
 * это сегодняшнее состояние, а не исчезновение. Выключенный профиль цели не
 * даёт: он убрал себя из публичного вовсе.
 */

import { prisma } from "@/lib/prisma";
import type { MapFocus } from "@/lib/map-start";
import { specialistDisplayName } from "@/lib/specialists/read";

export async function readSpecialistFocus(
  usernameRaw: string,
  locale: string,
): Promise<MapFocus | null> {
  const username = usernameRaw.trim().toLowerCase();
  if (!/^[a-z0-9_]{2,40}$/.test(username)) return null;
  // Место берётся у **направления** (слайс GF): зона переехала туда, и у профиля
  // она осталась только следом переезда. Если направлений несколько, цель —
  // первое открытое с выездом: это и есть место, с которого человек выезжает.
  const row = await prisma.specialistService.findFirst({
    where: {
      status: "ACTIVE",
      onsite: true,
      zoneLat: { not: null },
      zoneLon: { not: null },
      user: { username, specialistProfile: { enabled: true } },
    },
    orderBy: { createdAt: "asc" },
    select: {
      zoneLat: true,
      zoneLon: true,
      user: { select: { username: true, firstName: true, lastName: true, name: true, image: true } },
    },
  });
  if (!row || row.zoneLat === null || row.zoneLon === null || !row.user.username) return null;
  return {
    id: `pro:${row.user.username}`,
    lat: row.zoneLat,
    lon: row.zoneLon,
    mark: {
      label: specialistDisplayName(row.user) || row.user.username,
      logoUrl: row.user.image,
      href: `/${locale}/pro/${row.user.username}`,
    },
  };
}
