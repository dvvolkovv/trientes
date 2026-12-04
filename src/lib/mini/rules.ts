/**
 * Правила мини-паспорта частного лица (ТЗ WPP раздел 20), слайс DN — чистые, без Prisma.
 *
 * Модуль читают серверное действие, мастер в кабинете, публичная страница, фид карты и
 * тест: второй копии правил не заводим (болезнь списка локалей, уборка AU).
 */

import { hasLink } from "@/lib/promos/rules";
import { isProductCategory, type ProductCategory } from "@/lib/products/categories";
import { OFFER_CURRENCIES, parseAmount } from "@/lib/products/offers-rules";
import { RADIUS_MAX, RADIUS_MIN, ZONE_LABEL_MAX } from "@/lib/specialists/profile";

/** Управляющие знаки: текст уходит на публичную страницу. */
const CONTROL = /[\u0000-\u001f\u007f]/;
/** Те же знаки, но перевод строки разрешён — у описания есть абзацы. */
const CONTROL_PROSE = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/;

export const MINI_TITLE_MIN = 2;
export const MINI_TITLE_MAX = 80;
export const MINI_DESCRIPTION_MAX = 800;
export const MINI_QUANTITY_MAX = 100_000;

/** Пять фото хватает объявлению, а шестое — это уже галерея паспорта. */
export const MINI_PHOTOS_MAX = 5;
export const MINI_PHOTO_BYTES = 8 * 1024 * 1024;
export const MINI_VIDEO_BYTES = 30 * 1024 * 1024;

/** Живых объявлений на человека и новых в сутки — счёт до работы (приём BC). */
export const MINI_LIVE_MAX = 5;
export const MINI_DAILY_NEW = 3;

/** Срок жизни в днях. ТЗ называет 14 как пример; два соседних — чтобы был выбор. */
export const MINI_TERM_DAYS = [7, 14, 30] as const;
export type MiniTerm = (typeof MINI_TERM_DAYS)[number];

export function isMiniTerm(v: unknown): v is MiniTerm {
  const n = typeof v === "number" ? v : Number.parseInt(String(v ?? ""), 10);
  return (MINI_TERM_DAYS as readonly number[]).includes(n);
}

/**
 * Способ получения (ТЗ 20.1). Доставка — **самим продавцом**: службы доставки у нас нет
 * ни одной, и обещать её чужими руками нельзя.
 */
export const MINI_HANDOVER = ["pickup", "meet", "delivery"] as const;
export type MiniHandover = (typeof MINI_HANDOVER)[number];

export function normalizeHandover(raw: unknown): MiniHandover[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: MiniHandover[] = [];
  for (const v of list) {
    if (typeof v !== "string") continue;
    const key = v.trim() as MiniHandover;
    if ((MINI_HANDOVER as readonly string[]).includes(key) && !out.includes(key)) out.push(key);
  }
  return out;
}

/**
 * Единицы мини-паспорта — подмножество `OFFER_UNITS` (ТЗ 20.1 называет шт., кг, порцию).
 * Своего реестра единиц не заводим: цена частника и цена продавца меряются одним и тем
 * же, и расхождение двух списков читалось бы как случайность.
 */
export const MINI_UNITS = ["pcs", "kg", "g", "l", "pack", "portion", "service", "hour"] as const;
export type MiniUnit = (typeof MINI_UNITS)[number];

export function isMiniUnit(v: unknown): v is MiniUnit {
  return typeof v === "string" && (MINI_UNITS as readonly string[]).includes(v);
}

export type MiniInput = {
  title?: unknown;
  description?: unknown;
  categoryKey?: unknown;
  unit?: unknown;
  quantity?: unknown;
  price?: unknown;
  currency?: unknown;
  negotiable?: unknown;
  handover?: unknown;
  zoneLat?: unknown;
  zoneLon?: unknown;
  zoneLabel?: unknown;
  radiusKm?: unknown;
  termDays?: unknown;
  photos?: unknown;
  videoUrl?: unknown;
  homeFoodAck?: unknown;
};

export type MiniValues = {
  title: string;
  description: string | null;
  categoryKey: ProductCategory;
  unit: MiniUnit;
  quantity: number | null;
  price: number | null;
  currency: string;
  negotiable: boolean;
  handover: MiniHandover[];
  zoneLat: number | null;
  zoneLon: number | null;
  zoneLabel: string | null;
  radiusKm: number;
  termDays: MiniTerm;
  photos: string[];
  videoUrl: string | null;
  homeFoodAck: boolean;
};

export type MiniRefusal =
  | "title_required"
  | "title_too_long"
  | "description_too_long"
  | "category_invalid"
  | "unit_invalid"
  | "quantity_invalid"
  | "price_invalid"
  | "currency_invalid"
  | "zone_invalid"
  | "zone_label_too_long"
  | "radius_invalid"
  | "term_invalid"
  | "photos_too_many"
  | "media_not_ours"
  | "text_has_link"
  | "bad_chars";

export type MiniParse = { ok: true; values: MiniValues } | { ok: false; reason: MiniRefusal };

function coord(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = typeof raw === "number" ? raw : Number.parseFloat(String(raw).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** Наш ли это файл: чужой адрес исчезнет в день, когда его уберут (правило BY). */
export function isOwnMediaUrl(url: string): boolean {
  return /^\/uploads\/products\/[A-Za-z0-9._-]+$/.test(url);
}

function photoList(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string") continue;
    const url = v.trim();
    if (!url) continue;
    if (!isOwnMediaUrl(url)) return null;
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

/**
 * Разбор формы объявления. Заголовок обязателен сразу: строка без имени не нашлась бы ни
 * в кабинете автора, ни в списке — а публикация требует большего (`publishBlocker`).
 */
export function parseMiniInput(input: MiniInput): MiniParse {
  const title = typeof input.title === "string" ? input.title.trim().replace(/\s+/g, " ") : "";
  if (title.length < MINI_TITLE_MIN) return { ok: false, reason: "title_required" };
  if (title.length > MINI_TITLE_MAX) return { ok: false, reason: "title_too_long" };
  if (CONTROL.test(title)) return { ok: false, reason: "bad_chars" };

  const descRaw = typeof input.description === "string" ? input.description.trim() : "";
  if (descRaw.length > MINI_DESCRIPTION_MAX) return { ok: false, reason: "description_too_long" };
  if (descRaw && CONTROL_PROSE.test(descRaw)) return { ok: false, reason: "bad_chars" };
  const description = descRaw || null;

  // Ссылок в тексте нет вовсе (правило BG, повторено профилем специалиста DB): объявление
  // ставит кто угодно вошедший, и свободная ссылка в нём — ферма ссылок, а не товар.
  for (const value of [title, description]) {
    if (value && hasLink(value)) return { ok: false, reason: "text_has_link" };
  }

  if (!isProductCategory(input.categoryKey)) return { ok: false, reason: "category_invalid" };
  if (!isMiniUnit(input.unit)) return { ok: false, reason: "unit_invalid" };

  let quantity: number | null = null;
  if (input.quantity !== null && input.quantity !== undefined && String(input.quantity).trim() !== "") {
    const parsed = Number.parseFloat(String(input.quantity).replace(",", "."));
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > MINI_QUANTITY_MAX) {
      return { ok: false, reason: "quantity_invalid" };
    }
    quantity = Math.round(parsed * 1000) / 1000;
  }

  const negotiable =
    input.negotiable === true || input.negotiable === "true" || input.negotiable === "on";
  let price: number | null = null;
  if (!negotiable) {
    // Договорная цена — это **отсутствие** цены, а не ноль: ноль читался бы как
    // «отдаю бесплатно», а это другое обещание.
    const raw = typeof input.price === "string" ? input.price : String(input.price ?? "");
    if (raw.trim() !== "") {
      price = parseAmount(raw);
      if (price === null) return { ok: false, reason: "price_invalid" };
    }
  }

  const currency = typeof input.currency === "string" ? input.currency.trim().toUpperCase() : "EUR";
  if (!(OFFER_CURRENCIES as readonly string[]).includes(currency)) {
    return { ok: false, reason: "currency_invalid" };
  }

  const handover = normalizeHandover(input.handover);

  const zoneLat = coord(input.zoneLat);
  const zoneLon = coord(input.zoneLon);
  // Половина координаты местом не считается, и (0,0) — незаполненная форма, а не
  // Атлантика (правило точки приёма фазы 10).
  if ((zoneLat === null) !== (zoneLon === null)) return { ok: false, reason: "zone_invalid" };
  if (zoneLat !== null && zoneLon !== null) {
    if (Math.abs(zoneLat) > 90 || Math.abs(zoneLon) > 180) return { ok: false, reason: "zone_invalid" };
    if (zoneLat === 0 && zoneLon === 0) return { ok: false, reason: "zone_invalid" };
  }

  const labelRaw =
    typeof input.zoneLabel === "string" ? input.zoneLabel.trim().replace(/\s+/g, " ") : "";
  if (labelRaw.length > ZONE_LABEL_MAX) return { ok: false, reason: "zone_label_too_long" };
  if (labelRaw && CONTROL.test(labelRaw)) return { ok: false, reason: "bad_chars" };
  if (labelRaw && hasLink(labelRaw)) return { ok: false, reason: "text_has_link" };

  const radiusRaw = Number.parseInt(String(input.radiusKm ?? 5), 10);
  const radiusKm = Number.isFinite(radiusRaw) ? radiusRaw : 5;
  if (radiusKm < RADIUS_MIN || radiusKm > RADIUS_MAX) return { ok: false, reason: "radius_invalid" };

  if (input.termDays !== undefined && !isMiniTerm(input.termDays)) {
    return { ok: false, reason: "term_invalid" };
  }
  const termDays = (isMiniTerm(input.termDays) ? Number(input.termDays) : 14) as MiniTerm;

  const photos = photoList(input.photos);
  if (photos === null) return { ok: false, reason: "media_not_ours" };
  if (photos.length > MINI_PHOTOS_MAX) return { ok: false, reason: "photos_too_many" };

  let videoUrl: string | null = null;
  if (typeof input.videoUrl === "string" && input.videoUrl.trim()) {
    const url = input.videoUrl.trim();
    if (!isOwnMediaUrl(url)) return { ok: false, reason: "media_not_ours" };
    videoUrl = url;
  }

  return {
    ok: true,
    values: {
      title,
      description,
      categoryKey: input.categoryKey,
      unit: input.unit,
      quantity,
      price,
      currency,
      negotiable,
      handover,
      zoneLat,
      zoneLon,
      zoneLabel: labelRaw || null,
      radiusKm,
      termDays,
      photos,
      videoUrl,
      homeFoodAck:
        input.homeFoodAck === true || input.homeFoodAck === "true" || input.homeFoodAck === "on",
    },
  };
}

/** Категория, у которой ТЗ 20.3 требует предупреждения о местных правилах. */
export function needsHomeFoodNotice(categoryKey: string): boolean {
  return categoryKey === "food" || categoryKey === "drinks";
}

export type MiniPublishBlocker =
  | "photo_required"
  | "zone_required"
  | "handover_required"
  | "price_required"
  | "home_food_ack"
  | "live_limit";

/**
 * Чего не хватает для публикации. Покупатель смотрит на фото и должен понять, где взять и
 * за сколько, — поэтому фото, зона, способ получения и цена (либо честная отметка
 * «договорная») обязательны именно здесь, а не в самом черновике (приём DH).
 */
export function publishBlocker(input: {
  photos: string[];
  zoneLat: number | null;
  zoneLon: number | null;
  handover: string[];
  price: number | null;
  negotiable: boolean;
  categoryKey: string;
  homeFoodAck: boolean;
  liveCount: number;
}): MiniPublishBlocker | null {
  if (input.photos.length === 0) return "photo_required";
  if (input.zoneLat === null || input.zoneLon === null) return "zone_required";
  if (input.handover.length === 0) return "handover_required";
  if (!input.negotiable && input.price === null) return "price_required";
  if (needsHomeFoodNotice(input.categoryKey) && !input.homeFoodAck) return "home_food_ack";
  if (input.liveCount >= MINI_LIVE_MAX) return "live_limit";
  return null;
}

export type MiniState = "DRAFT" | "LIVE" | "EXPIRED" | "SOLD_OUT" | "SUSPENDED" | "MOVED";

export type MiniStamps = {
  publishedAt: Date | null;
  expiresAt: Date | null;
  soldOutAt: Date | null;
  suspendedAt: Date | null;
  movedToProductId: string | null;
};

/**
 * Состояние объявления. Выводится из штампов, а не хранится колонкой: истёкший срок гасит
 * объявление **сам** (правило AS о праве с истёкшим сроком), и прогон, который мог бы не
 * состояться, тут ни при чём.
 *
 * Порядок проверок — порядок силы: перенос и надзор старше срока, срок старше «продано».
 */
export function miniState(row: MiniStamps, now: Date = new Date()): MiniState {
  if (row.movedToProductId) return "MOVED";
  if (row.suspendedAt) return "SUSPENDED";
  if (!row.publishedAt) return "DRAFT";
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) return "EXPIRED";
  if (row.soldOutAt) return "SOLD_OUT";
  return "LIVE";
}

/** Видно ли объявление снаружи — ровно одно состояние, и это правило одно на все экраны. */
export function miniVisible(row: MiniStamps, now: Date = new Date()): boolean {
  return miniState(row, now) === "LIVE";
}

/** Конец срока от сегодня: продление считает срок заново, а не прибавляет к прошедшему. */
export function expiryFrom(now: Date, termDays: number): Date {
  return new Date(now.getTime() + termDays * 24 * 60 * 60 * 1000);
}
