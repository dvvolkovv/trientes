/**
 * Правила заказа услуги — чистые, без Prisma. Спека
 * `docs/superpowers/specs/2026-12-03-service-order-cycle-design.md`.
 *
 * Денег в слайсе нет: смета подписывается, но сумма не блокируется, акт
 * подписывается, но списания нет. Поэтому здесь нет ни одного правила про
 * платёж — и каждое место на экране, где по ТЗ стоят деньги, говорит это
 * словами (прецеденты CK «продажа — не платёж» и BD «кэшбэк — ставка»).
 *
 * Пределы берутся импортом смысла, а не копией числа: разговор и вложения те же
 * по природе, и расхождение в потолках читалось бы как случайность.
 */

import { ATTACHMENT_MAX_BYTES } from "@/lib/cases/attachments";
import { BLOCK_REASON_CHARS } from "@/lib/customer-messages/rules";
import { OFFER_CURRENCIES, OFFER_UNITS, parseAmount } from "@/lib/products/offers-rules";

export const ORDER_STATUSES = [
  "REQUESTED",
  "DECLINED",
  "CANCELLED",
  "ACCEPTED",
  "QUOTED",
  "IN_PROGRESS",
  "ACT_PENDING",
  "DONE",
  "DISPUTED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type OrderSide = "SPECIALIST" | "CUSTOMER";

/** Заказ, который ещё идёт: он же делает специалиста занятым на карте. */
export const ACTIVE_STATUSES: readonly OrderStatus[] = [
  "REQUESTED",
  "ACCEPTED",
  "QUOTED",
  "IN_PROGRESS",
  "ACT_PENDING",
];

export function isActiveStatus(status: OrderStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

/**
 * Вызов на карте занятым не делает: специалист ещё не согласился, и скрывать его
 * из-за чужой просьбы значило бы прятать свободного мастера (разбор DD о
 * назначенной, но не взятой задаче).
 */
export const WORKING_STATUSES: readonly OrderStatus[] = ["ACCEPTED", "QUOTED", "IN_PROGRESS", "ACT_PENDING"];

/** Вызовов в сутки на заказчика: счёт до работы (приём BC). */
export const ORDER_DAILY_CALLS = 10;
/** Активных заказов у одного специалиста. */
export const ORDER_ACTIVE_PER_PRO = 20;
export const ORDER_TITLE_CHARS = 120;
export const ORDER_DETAILS_CHARS = 2000;
export const ORDER_ADDRESS_CHARS = 200;
export const ORDER_NOTES_CHARS = 2000;
export const ORDER_REVIEW_CHARS = 1000;
export const ORDER_QUOTE_LINES = 30;
export { ORDER_MEDIA_PER_DOC } from "@/lib/orders/media-kinds";
export const ORDER_MEDIA_MAX_BYTES = ATTACHMENT_MAX_BYTES;
export const ORDER_REASON_CHARS = BLOCK_REASON_CHARS;
/** ТЗ: рабочий диапазон 80–100, ниже — спор. */
export const ORDER_PASS_SCORE = 80;

export const ORDER_CURRENCIES = OFFER_CURRENCIES;
export const ORDER_UNITS = OFFER_UNITS;

/**
 * Карточки шагов в разговоре (ТЗ: «ключевые документы приходят в чат
 * карточками»). Список закрыт и накрыт тестом: живые прогоны проекта дважды
 * ловили код на экране вместо слов (`TASK_CREATED` в BF, `SLIDES` в CE).
 */
export const ORDER_EVENTS = [
  "REQUESTED",
  "ACCEPTED",
  "DECLINED",
  "CANCELLED",
  "SURVEYED",
  "QUOTED",
  "QUOTE_SIGNED",
  "QUOTE_DECLINED",
  "ACT_ISSUED",
  "ACT_SIGNED",
  "RATED",
  "DISPUTED",
] as const;
export type OrderEvent = (typeof ORDER_EVENTS)[number];

export type OrderAction =
  | "accept"
  | "decline"
  | "cancel"
  | "survey"
  | "quote"
  | "sign_quote"
  | "decline_quote"
  | "act"
  | "sign_act"
  | "rate";

/**
 * Один набор правил на обе стороны: он же решает, какие кнопки рисовать. Вторая
 * копия правила в браузере разошлась бы с первой (решение BF о переходах задачи).
 *
 * Отмена разрешена обеим стороном до подписанного акта: запретить её в работе
 * значило бы оставлять заказ висеть вечно, а висящий заказ хуже отменённого с
 * причиной. После принятия отмена требует причины.
 */
export function canAct(
  status: OrderStatus,
  action: OrderAction,
  side: OrderSide,
  ctx: { hasSurvey?: boolean; hasSignedQuote?: boolean; rated?: boolean } = {},
): boolean {
  const pro = side === "SPECIALIST";
  const customer = side === "CUSTOMER";
  switch (action) {
    case "accept":
    case "decline":
      return pro && status === "REQUESTED";
    case "cancel":
      return isActiveStatus(status);
    case "survey":
      // Дефектовка дополняется, пока смета не подписана: после подписи она
      // неизменяема — смета согласована по ней.
      return pro && (status === "ACCEPTED" || status === "QUOTED") && ctx.hasSignedQuote !== true;
    case "quote":
      // Первая смета требует дефектовки (ТЗ: смета после дефектовки). Доп. работы
      // в работе — та же дверь: новое согласование, а не правка подписанного.
      if (!pro) return false;
      if (status === "ACCEPTED" || status === "QUOTED") return ctx.hasSurvey === true;
      return status === "IN_PROGRESS";
    case "sign_quote":
    case "decline_quote":
      return customer && status === "QUOTED";
    case "act":
      return pro && status === "IN_PROGRESS";
    case "sign_act":
      return customer && status === "ACT_PENDING";
    case "rate":
      // Оценка ставится один раз: она уже пошла в рейтинг и в спор, и
      // переставлять её значило бы переписывать начатый разбор.
      return customer && (status === "DONE" || status === "DISPUTED") && ctx.rated !== true;
  }
}

type Ok<T> = { ok: true; value: T };
type Bad<R extends string> = { ok: false; reason: R };

export type CallReason =
  | "title_required"
  | "title_too_long"
  | "details_too_long"
  | "address_too_long"
  | "date_invalid"
  | "daily_limit"
  | "pair_busy"
  | "pro_overloaded"
  | "profile_off"
  | "self_order";

export type CallValue = {
  title: string;
  details: string | null;
  address: string | null;
  preferredAt: Date | null;
};

/**
 * Вызов. Порядок проверок — порядок их силы: кто и можно ли вообще, потом
 * потолки, потом форма текста (тот же порядок, которым BG проверяет отключения
 * перед квотой).
 *
 * «Один активный заказ на пару» — иначе нитка заполняется карточками двух
 * заказов, и человек не разберёт, какой шаг к какому относится.
 */
export function validateCall(
  input: { title: string; details: string; address: string; preferredAt: string },
  ctx: {
    self: boolean;
    profileEnabled: boolean;
    todayCalls: number;
    pairActive: boolean;
    proActive: number;
    now: Date;
  },
): Ok<CallValue> | Bad<CallReason> {
  if (ctx.self) return { ok: false, reason: "self_order" };
  if (!ctx.profileEnabled) return { ok: false, reason: "profile_off" };
  if (ctx.pairActive) return { ok: false, reason: "pair_busy" };
  if (ctx.todayCalls >= ORDER_DAILY_CALLS) return { ok: false, reason: "daily_limit" };
  if (ctx.proActive >= ORDER_ACTIVE_PER_PRO) return { ok: false, reason: "pro_overloaded" };

  const title = input.title.trim();
  if (!title) return { ok: false, reason: "title_required" };
  if (title.length > ORDER_TITLE_CHARS) return { ok: false, reason: "title_too_long" };
  const details = input.details.trim();
  if (details.length > ORDER_DETAILS_CHARS) return { ok: false, reason: "details_too_long" };
  const address = input.address.trim();
  if (address.length > ORDER_ADDRESS_CHARS) return { ok: false, reason: "address_too_long" };

  let preferredAt: Date | null = null;
  const when = input.preferredAt.trim();
  if (when) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(when)) return { ok: false, reason: "date_invalid" };
    // Конец дня по UTC: часового пояса у пары в данных нет, и «к 18:00» означало
    // бы неизвестно чей вечер (дословно разбор срока задачи в BF).
    const parsed = new Date(`${when}T23:59:59.000Z`);
    if (Number.isNaN(parsed.getTime())) return { ok: false, reason: "date_invalid" };
    const today = new Date(ctx.now);
    today.setUTCHours(0, 0, 0, 0);
    if (parsed.getTime() < today.getTime()) return { ok: false, reason: "date_invalid" };
    preferredAt = parsed;
  }

  return {
    ok: true,
    value: { title, details: details || null, address: address || null, preferredAt },
  };
}

export type QuoteLineInput = { name: string; qty: string; unit: string; price: string };
export type QuoteLine = { name: string; qty: number; unit: string; price: number; sum: number };

export type QuoteReason =
  | "lines_required"
  | "too_many_lines"
  | "line_name_required"
  | "line_qty_invalid"
  | "line_unit_invalid"
  | "line_price_invalid"
  | "currency_invalid"
  | "note_too_long";

export type QuoteValue = { currency: string; lines: QuoteLine[]; total: number; note: string | null };

/** Количество — то же числовое правило, что у цены: запятая и точка значат одно. */
function parseQty(raw: string): number | null {
  const text = raw.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const value = Number(text);
  return value > 0 ? value : null;
}

/** Деньги считаем в копейках: 0,1 × 3 в двоичной дроби даёт не 0,3. */
function money(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Смета. Итог считает **сервер**: присланное браузером число — заявление стороны,
 * а в подписанном документе у итога должен быть один автор (правило BI).
 */
export function validateQuote(input: {
  currency: string;
  note: string;
  lines: readonly QuoteLineInput[];
}): Ok<QuoteValue> | Bad<QuoteReason> {
  if (!(ORDER_CURRENCIES as readonly string[]).includes(input.currency)) {
    return { ok: false, reason: "currency_invalid" };
  }
  const note = input.note.trim();
  if (note.length > ORDER_NOTES_CHARS) return { ok: false, reason: "note_too_long" };

  const filled = input.lines.filter(
    (l) => l.name.trim() || l.qty.trim() || l.price.trim(),
  );
  if (filled.length === 0) return { ok: false, reason: "lines_required" };
  if (filled.length > ORDER_QUOTE_LINES) return { ok: false, reason: "too_many_lines" };

  const lines: QuoteLine[] = [];
  for (const raw of filled) {
    const name = raw.name.trim();
    if (!name) return { ok: false, reason: "line_name_required" };
    const qty = parseQty(raw.qty);
    if (qty === null) return { ok: false, reason: "line_qty_invalid" };
    if (!(ORDER_UNITS as readonly string[]).includes(raw.unit)) {
      return { ok: false, reason: "line_unit_invalid" };
    }
    const price = parseAmount(raw.price);
    if (price === null) return { ok: false, reason: "line_price_invalid" };
    lines.push({ name: name.slice(0, ORDER_TITLE_CHARS), qty, unit: raw.unit, price, sum: money(qty * price) });
  }

  const total = money(lines.reduce((acc, l) => acc + l.sum, 0));
  return { ok: true, value: { currency: input.currency, lines, total, note: note || null } };
}

/** Колонка `lines` — JSONB: читаем терпимо, мусор отбрасываем (правило чтения AO). */
export function parseQuoteLines(value: unknown): QuoteLine[] {
  if (!Array.isArray(value)) return [];
  const out: QuoteLine[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name : "";
    const qty = typeof r.qty === "number" && Number.isFinite(r.qty) ? r.qty : null;
    const price = typeof r.price === "number" && Number.isFinite(r.price) ? r.price : null;
    const unit = typeof r.unit === "string" ? r.unit : "";
    if (!name || qty === null || price === null) continue;
    const sum = typeof r.sum === "number" && Number.isFinite(r.sum) ? r.sum : money(qty * price);
    out.push({ name, qty, unit, price, sum });
    if (out.length === ORDER_QUOTE_LINES) break;
  }
  return out;
}

export type NotesReason = "notes_required" | "notes_too_long";

/**
 * Заметки дефектовки и акта. Акт требует слов, но **не требует снимков**: услуга
 * без следа существует (консультация, настройка), и требование фото заставило бы
 * фотографировать стену. Снимки форма просит, но не вымогает.
 */
export function validateNotes(raw: string): Ok<string> | Bad<NotesReason> {
  const text = raw.trim();
  if (text.length < ORDER_REASON_CHARS) return { ok: false, reason: "notes_required" };
  if (text.length > ORDER_NOTES_CHARS) return { ok: false, reason: "notes_too_long" };
  return { ok: true, value: text };
}

export type ScoreReason = "score_invalid" | "review_too_long";

export type ScoreValue = { score: number; review: string | null };

export function validateScore(scoreRaw: string, reviewRaw: string): Ok<ScoreValue> | Bad<ScoreReason> {
  const text = scoreRaw.trim();
  if (!/^\d{1,3}$/.test(text)) return { ok: false, reason: "score_invalid" };
  const score = Number(text);
  if (score < 0 || score > 100) return { ok: false, reason: "score_invalid" };
  const review = reviewRaw.trim();
  if (review.length > ORDER_REVIEW_CHARS) return { ok: false, reason: "review_too_long" };
  return { ok: true, value: { score, review: review || null } };
}

/**
 * Оценка ниже 80 переводит заказ в спор (ТЗ). Технадзора в слайсе нет честно: кто
 * он на платформе и кто платит за проверку — открытый вопрос самого ТЗ. Оценка при
 * этом **всё равно идёт в рейтинг**: это мнение заказчика, и спрятать его значило
 * бы переписать его слова.
 */
export function statusAfterScore(score: number): OrderStatus {
  return score >= ORDER_PASS_SCORE ? "DONE" : "DISPUTED";
}

/** Причина — тот же порог, что у причин отказа во всём проекте. */
export function validateReason(raw: string): Ok<string> | Bad<"reason_required"> {
  const text = raw.trim();
  return text.length >= ORDER_REASON_CHARS
    ? { ok: true, value: text.slice(0, 300) }
    : { ok: false, reason: "reason_required" };
}
