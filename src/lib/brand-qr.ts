/**
 * Фирменный QR предприятия: правила без рисования и без базы (слайс HD, ТЗ
 * «Фирменный QR-код с логотипом»).
 *
 * Три решения, на которых стоит модуль.
 *
 * **Уровень H обязателен, и это измерено, а не предположено.** Логотип в середине
 * выбивает модули, и символ обязан их восстановить. Живой замер 19.12.2026 (наш
 * кодировщик + независимый декодер jsQR, ссылки билета, абонемента и чека): уровень M
 * читается при выбитых 8 % площади и **не читается** при 12 %; уровень H читается при
 * 16 % всегда, при 20 % — не у всякого символа, при 25 % — ни у одного. Отсюда две
 * ступени логотипа (`small` ≈ 9 %, `medium` ≈ 16 %) и отказ от 20 %, которые называет
 * ТЗ: обещать долю, которую переживает половина кодов, нельзя.
 *
 * **Цвет — только тёмный на белом, с проверкой.** Читатели ждут тёмного на светлом, и
 * половина не читает другого (решение `QrCodeSvg`). Светлый фон не настраивается
 * вовсе: белый — единственное, в чём уверены все сканеры. Контраст меряется по WCAG
 * (относительная яркость), порог 7:1 — строже глаза, потому что судит камера в
 * сумерках, а не человек.
 *
 * **Формы угловых квадратов нет.** ТЗ зовёт её «по желанию»; скруглённые углы сканеры
 * читают хуже, а «форма» — это набор видов, который надо выбирать и проверять каждый
 * отдельно. Цвет углов есть: он формы символа не меняет.
 *
 * Настройки нет вовсе — код рисуется обычным, чёрным на белом (`BRAND_QR_PLAIN`).
 * Логотипа Trientes в чужой билет не ставим: код ведёт на страницу предприятия, и наш
 * знак там был бы нашей рекламой на их бумаге.
 */
import type { QrLevel } from "@/lib/qr";

/** Доли площади символа под логотипом. Больше `medium` не предлагаем — см. замер выше. */
export const LOGO_SIZES = {
  small: 0.09,
  medium: 0.16,
} as const;

export type LogoSize = keyof typeof LOGO_SIZES;

/** Контраст тёмного цвета с белым фоном ниже этого — отказ. */
export const MIN_QR_CONTRAST = 7;

/** Подпись рамки длиннее этого не принимается: она печатается под кодом в одну-две строки. */
export const MAX_QR_CAPTION = 60;

/** Откуда знак в середине кода. */
export const LOGO_SOURCES = ["none", "company", "own"] as const;
export type LogoSource = (typeof LOGO_SOURCES)[number];

export interface BrandQr {
  /** Тёмный цвет модулей, `#rrggbb` строчными. */
  color: string;
  /** Цвет трёх угловых квадратов; `null` — тот же, что у модулей. */
  cornerColor: string | null;
  /** Адрес логотипа в середине; `null` — логотипа нет. */
  logoUrl: string | null;
  /** Доля площади под логотипом; значима только при `logoUrl`. */
  logoSize: LogoSize;
  /** Подпись под кодом; `null` — подписи нет. */
  caption: string | null;
}

/** Обычный код: чёрное на белом, без логотипа и подписи — вид до слайса HD. */
export const BRAND_QR_PLAIN: BrandQr = {
  color: "#000000",
  cornerColor: null,
  logoUrl: null,
  logoSize: "medium",
  caption: null,
};

/** Уровень коррекции, который нужен коду: с логотипом — H, без него — M. */
export function levelFor(brand: BrandQr): QrLevel {
  return brand.logoUrl ? "H" : "M";
}

/** Фирменный ли это код (а не наш обычный): по нему решается, показывать ли подпись и рамку. */
export function isBranded(brand: BrandQr): boolean {
  return brand.color !== BRAND_QR_PLAIN.color || brand.logoUrl !== null || brand.caption !== null;
}

/** `#rrggbb` строчными; `null` — не цвет. Трёхзначная запись разворачивается. */
export function normalizeHex(input: string | null | undefined): string | null {
  const raw = (input ?? "").trim().toLowerCase();
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(raw);
  if (!m) return null;
  const hex = m[1]!;
  return hex.length === 3 ? `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}` : `#${hex}`;
}

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Относительная яркость цвета по WCAG 2.1. */
export function luminance(hex: string): number {
  const h = normalizeHex(hex);
  if (!h) return 0;
  const r = channel(parseInt(h.slice(1, 3), 16));
  const g = channel(parseInt(h.slice(3, 5), 16));
  const b = channel(parseInt(h.slice(5, 7), 16));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Контраст цвета с белым фоном, 1…21. */
export function contrastWithWhite(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}

/** Квадрат под логотипом в модулях: сторона и границы, выровненные по сетке. */
export function logoBox(size: number, share: number): { from: number; to: number; side: number } {
  const side = Math.round(Math.sqrt(share) * size);
  const from = Math.floor((size - side) / 2);
  return { from, to: from + side, side };
}

/** Закрывает ли квадрат логотипа модуль (x, y). */
export function inLogo(x: number, y: number, box: { from: number; to: number }): boolean {
  return x >= box.from && x < box.to && y >= box.from && y < box.to;
}

/** Модуль внутри одного из трёх угловых квадратов 7×7 (их белая рамка в квадрат не входит). */
export function inCorner(x: number, y: number, size: number): boolean {
  const top = y < 7;
  const bottom = y >= size - 7;
  const left = x < 7;
  const right = x >= size - 7;
  return (top && left) || (top && right) || (bottom && left);
}

export type BrandQrReason =
  | "color_invalid"
  | "color_too_light"
  | "corner_invalid"
  | "corner_too_light"
  | "logo_size_invalid"
  | "logo_not_ours"
  | "caption_too_long"
  | "unreadable";

export interface BrandQrInput {
  color?: string | null;
  cornerColor?: string | null;
  logoUrl?: string | null;
  logoSize?: string | null;
  caption?: string | null;
}

/**
 * Разбор настройки. Отказ по имени, а не молчаливая подмена: продавец набрал
 * оранжевый — он должен услышать, что его код не прочтут, а не увидеть чёрный.
 */
export function parseBrandQr(input: BrandQrInput): { ok: true; value: BrandQr } | { ok: false; reason: BrandQrReason } {
  const color = normalizeHex(input.color) ?? (input.color ? null : BRAND_QR_PLAIN.color);
  if (!color) return { ok: false, reason: "color_invalid" };
  if (contrastWithWhite(color) < MIN_QR_CONTRAST) return { ok: false, reason: "color_too_light" };

  let cornerColor: string | null = null;
  const rawCorner = (input.cornerColor ?? "").trim();
  if (rawCorner) {
    cornerColor = normalizeHex(rawCorner);
    if (!cornerColor) return { ok: false, reason: "corner_invalid" };
    if (contrastWithWhite(cornerColor) < MIN_QR_CONTRAST) return { ok: false, reason: "corner_too_light" };
  }

  const rawSize = (input.logoSize ?? "medium").trim();
  if (!(rawSize in LOGO_SIZES)) return { ok: false, reason: "logo_size_invalid" };

  const caption = (input.caption ?? "").trim().replace(/\s+/g, " ") || null;
  if (caption && caption.length > MAX_QR_CAPTION) return { ok: false, reason: "caption_too_long" };

  const logoUrl = (input.logoUrl ?? "").trim() || null;

  return { ok: true, value: { color, cornerColor, logoUrl, logoSize: rawSize as LogoSize, caption } };
}

/** Настройка предприятия как она лежит в базе. */
export interface BrandQrRow {
  qrColor: string | null;
  qrCornerColor: string | null;
  qrLogoUrl: string | null;
  qrLogoSource: string | null;
  qrLogoSize: string | null;
  qrCaption: string | null;
  logoUrl: string | null;
}

/** Адрес знака по источнику: `company` следует за логотипом карточки, `own` — свой файл. */
export function logoUrlOf(row: BrandQrRow): string | null {
  const source = (row.qrLogoSource ?? "none") as LogoSource;
  if (source === "company") return row.logoUrl;
  if (source === "own") return row.qrLogoUrl;
  return null;
}

/**
 * Настройка строки предприятия. Логотип берётся свой, иначе логотип карточки — так в
 * ТЗ; негодная запись читается как «настройки нет» (правило журнала: строка старого
 * вида должна остаться читаемой, но врать о виде она не должна).
 */
export function brandQrOf(row: BrandQrRow | null | undefined): BrandQr {
  if (!row) return BRAND_QR_PLAIN;
  const color = normalizeHex(row.qrColor);
  const logoUrl = logoUrlOf(row);
  const configured = logoUrl !== null || row.qrCaption !== null || color !== null;
  if (!configured) return BRAND_QR_PLAIN;
  const parsed = parseBrandQr({
    color: color ?? BRAND_QR_PLAIN.color,
    cornerColor: row.qrCornerColor,
    logoUrl,
    logoSize: row.qrLogoSize ?? "medium",
    caption: row.qrCaption,
  });
  return parsed.ok ? parsed.value : BRAND_QR_PLAIN;
}

/** Поля строки, которые читает `brandQrOf`. */
export const BRAND_QR_SELECT = {
  qrColor: true,
  qrCornerColor: true,
  qrLogoUrl: true,
  qrLogoSource: true,
  qrLogoSize: true,
  qrCaption: true,
  logoUrl: true,
} as const;

/** Годный ли это источник знака. */
export function isLogoSource(v: string | null | undefined): v is LogoSource {
  return !!v && (LOGO_SOURCES as readonly string[]).includes(v);
}
