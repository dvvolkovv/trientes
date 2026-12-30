/**
 * Чтение мини-паспортов (слайс DN).
 *
 * Форма строки одна на все экраны — кабинет автора, публичная страница, фид карты, —
 * иначе поле, добавленное в ответ, пришлось бы помнить в трёх местах (болезнь списка
 * локалей, уборка AU).
 */

import { formatTrientesNo } from "@/lib/classification/tcc";
import { prisma } from "@/lib/prisma";
import type { Bbox } from "@/lib/crypto-map";
import { miniState, miniVisible, type MiniState } from "@/lib/mini/rules";

const AUTHOR_SELECT = {
  id: true,
  username: true,
  firstName: true,
  lastName: true,
  name: true,
  image: true,
} as const;

const ROW_SELECT = {
  id: true,
  trientesNo: true,
  title: true,
  description: true,
  categoryKey: true,
  unit: true,
  quantity: true,
  price: true,
  currency: true,
  negotiable: true,
  handover: true,
  zoneLat: true,
  zoneLon: true,
  zoneLabel: true,
  radiusKm: true,
  photos: true,
  videoUrl: true,
  termDays: true,
  publishedAt: true,
  expiresAt: true,
  soldOutAt: true,
  suspendedAt: true,
  suspendReason: true,
  movedToProductId: true,
  moderation: true,
  homeFoodAck: true,
  createdAt: true,
  author: { select: AUTHOR_SELECT },
} as const;

export type MiniRow = {
  id: string;
  /** Номер объявления Trientes `TRM-…` (слайс JV). */
  trientesId: string;
  title: string;
  description: string | null;
  categoryKey: string;
  unit: string;
  quantity: number | null;
  price: number | null;
  currency: string;
  negotiable: boolean;
  handover: string[];
  zoneLat: number | null;
  zoneLon: number | null;
  zoneLabel: string | null;
  radiusKm: number;
  photos: string[];
  videoUrl: string | null;
  termDays: number;
  publishedAt: Date | null;
  expiresAt: Date | null;
  soldOutAt: Date | null;
  suspendedAt: Date | null;
  suspendReason: string | null;
  movedToProductId: string | null;
  moderation: string | null;
  homeFoodAck: boolean;
  createdAt: Date;
  state: MiniState;
  author: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string | null;
  };
};

/** Имя человека на экране: имя и фамилия, иначе имя входа (приём DB). */
export function miniAuthorName(u: {
  firstName?: string | null;
  lastName?: string | null;
  name?: string | null;
  username?: string | null;
}): string {
  const full = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
  return full || (u.name ?? "").trim() || (u.username ?? "");
}

export function photoList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === "string" && v.length > 0);
}

type DbRow = {
  id: string;
  trientesNo: number;
  title: string;
  description: string | null;
  categoryKey: string;
  unit: string;
  quantity: unknown;
  price: unknown;
  currency: string;
  negotiable: boolean;
  handover: string[];
  zoneLat: number | null;
  zoneLon: number | null;
  zoneLabel: string | null;
  radiusKm: number;
  photos: unknown;
  videoUrl: string | null;
  termDays: number;
  publishedAt: Date | null;
  expiresAt: Date | null;
  soldOutAt: Date | null;
  suspendedAt: Date | null;
  suspendReason: string | null;
  movedToProductId: string | null;
  moderation: string | null;
  homeFoodAck: boolean;
  createdAt: Date;
  author: {
    id: string;
    username: string | null;
    firstName: string | null;
    lastName: string | null;
    name: string | null;
    image: string | null;
  };
};

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function toMiniRow(row: DbRow, now: Date = new Date()): MiniRow {
  return {
    id: row.id,
    trientesId: formatTrientesNo(row.trientesNo, "M"),
    title: row.title,
    description: row.description,
    categoryKey: row.categoryKey,
    unit: row.unit,
    quantity: num(row.quantity),
    price: num(row.price),
    currency: row.currency,
    negotiable: row.negotiable,
    handover: row.handover,
    zoneLat: row.zoneLat,
    zoneLon: row.zoneLon,
    zoneLabel: row.zoneLabel,
    radiusKm: row.radiusKm,
    photos: photoList(row.photos),
    videoUrl: row.videoUrl,
    termDays: row.termDays,
    publishedAt: row.publishedAt,
    expiresAt: row.expiresAt,
    soldOutAt: row.soldOutAt,
    suspendedAt: row.suspendedAt,
    suspendReason: row.suspendReason,
    movedToProductId: row.movedToProductId,
    moderation: row.moderation,
    homeFoodAck: row.homeFoodAck,
    createdAt: row.createdAt,
    state: miniState(row, now),
    author: {
      id: row.author.id,
      username: row.author.username ?? "",
      displayName: miniAuthorName(row.author),
      avatarUrl: row.author.image,
    },
  };
}

/** Свои объявления, включая снятые и перенесённые: это история человека. */
export async function listOwnMinis(userId: string): Promise<MiniRow[]> {
  const rows = await prisma.miniPassport.findMany({
    where: { authorUserId: userId },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: ROW_SELECT,
  });
  const now = new Date();
  return rows.map((r) => toMiniRow(r as DbRow, now));
}

export async function readMini(id: string): Promise<MiniRow | null> {
  if (!id) return null;
  const row = await prisma.miniPassport.findUnique({ where: { id }, select: ROW_SELECT });
  return row ? toMiniRow(row as DbRow) : null;
}

/** Сколько живых объявлений у человека — число для потолка и для экрана. */
export async function countLiveMinis(userId: string, exceptId?: string): Promise<number> {
  const rows = await prisma.miniPassport.findMany({
    where: {
      authorUserId: userId,
      publishedAt: { not: null },
      soldOutAt: null,
      suspendedAt: null,
      movedToProductId: null,
      expiresAt: { gt: new Date() },
    },
    select: { id: true },
  });
  return rows.filter((r) => r.id !== exceptId).length;
}

/**
 * Объявления в кадре карты. Условия видимости — те же, что у чистой `miniVisible`,
 * только выраженные запросом: запрос это ускорение правила, а не второе правило,
 * поэтому результат ещё раз просеивается ею же.
 */
export async function readMinisInBbox(bbox: Bbox, now: Date = new Date()): Promise<MiniRow[]> {
  const rows = await prisma.miniPassport.findMany({
    where: {
      publishedAt: { not: null },
      soldOutAt: null,
      suspendedAt: null,
      movedToProductId: null,
      expiresAt: { gt: now },
      zoneLat: { gte: bbox.minLat, lte: bbox.maxLat },
      zoneLon: { gte: bbox.minLon, lte: bbox.maxLon },
    },
    orderBy: { publishedAt: "desc" },
    take: 120,
    select: ROW_SELECT,
  });
  return rows.map((r) => toMiniRow(r as DbRow, now)).filter((r) => miniVisible(r, now));
}

/** Радиус поиска похожих для подсказки цены. Свой — подсказка про «рядом», а не про мир. */
const SIMILAR_KM = 50;

/**
 * Подсказка цены — медиана живых объявлений той же категории и единицы рядом (ТЗ 20.1).
 * Считается по **нашим** данным, а не выдумывается моделью; похожих нет — ответа нет
 * вовсе (правило `levelFor(null)` в BD): «примерно столько» без единого похожего
 * предложения было бы выдумкой.
 */
export async function priceHint(input: {
  categoryKey: string;
  unit: string;
  lat: number | null;
  lon: number | null;
}): Promise<{ price: number; currency: string; count: number } | null> {
  if (input.lat === null || input.lon === null) return null;
  const dLat = SIMILAR_KM / 111;
  const cos = Math.cos((input.lat * Math.PI) / 180);
  const dLon = Math.abs(cos) < 1e-6 ? 180 : dLat / cos;
  const rows = await prisma.miniPassport.findMany({
    where: {
      publishedAt: { not: null },
      soldOutAt: null,
      suspendedAt: null,
      movedToProductId: null,
      expiresAt: { gt: new Date() },
      categoryKey: input.categoryKey,
      unit: input.unit,
      price: { not: null },
      zoneLat: { gte: input.lat - dLat, lte: input.lat + dLat },
      zoneLon: { gte: input.lon - dLon, lte: input.lon + dLon },
    },
    select: { price: true, currency: true },
    take: 200,
  });
  if (rows.length === 0) return null;
  // Валюты не складываются (правило CK и CL): подсказка считается по самой частой
  // валюте рядом, а не по смешанному набору чисел.
  const byCurrency = new Map<string, number[]>();
  for (const r of rows) {
    const value = num(r.price);
    if (value === null) continue;
    const list = byCurrency.get(r.currency) ?? [];
    list.push(value);
    byCurrency.set(r.currency, list);
  }
  let best: { currency: string; values: number[] } | null = null;
  for (const [currency, values] of byCurrency) {
    if (!best || values.length > best.values.length) best = { currency, values };
  }
  if (!best || best.values.length === 0) return null;
  const sorted = [...best.values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { price: Math.round(median * 100) / 100, currency: best.currency, count: sorted.length };
}
