/**
 * Цель карты «покажи это объявление» (слайс DN): `?mini=<id>`.
 *
 * Строки в фиде точек у мини-паспорта нет (у него зона, а не адрес) — ровно как у
 * специалиста в DB, — поэтому карточке открываться нечему, но знак на месте стоит:
 * иначе карта встаёт на пустом поле без всякой отметки (починка CD).
 *
 * Снятое, проданное, истёкшее и перенесённое цели не даёт: публичного у него больше
 * ничего нет, и вести человека знаком в никуда незачем.
 */

import { prisma } from "@/lib/prisma";
import type { MapFocus } from "@/lib/map-start";
import { photoList } from "@/lib/mini/read";

export async function readMiniFocus(idRaw: string, locale: string): Promise<MapFocus | null> {
  const id = idRaw.trim();
  if (!/^[a-z0-9]{10,40}$/i.test(id)) return null;
  const row = await prisma.miniPassport.findFirst({
    where: {
      id,
      publishedAt: { not: null },
      soldOutAt: null,
      suspendedAt: null,
      movedToProductId: null,
      expiresAt: { gt: new Date() },
      zoneLat: { not: null },
      zoneLon: { not: null },
    },
    select: { id: true, title: true, photos: true, zoneLat: true, zoneLon: true },
  });
  if (!row || row.zoneLat === null || row.zoneLon === null) return null;
  return {
    id: `mini:${row.id}`,
    lat: row.zoneLat,
    lon: row.zoneLon,
    mark: {
      label: row.title,
      logoUrl: photoList(row.photos)[0] ?? null,
      href: `/${locale}/mini/${row.id}`,
    },
  };
}
