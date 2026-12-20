/**
 * Возврат и спор (слайс HN, ТЗ аналитика — «Правила продажи, возвраты и споры»).
 * Спека `docs/superpowers/specs/2026-12-20-returns-and-disputes-design.md`.
 *
 * Здесь только чистые правила: окно подачи, разбор формы, состояние по штампам и то,
 * кому что можно. Их же читает экран, чтобы погасить кнопку **со словами**, а не молча
 * (правило BG), и они же стоят в самих действиях — экран без серверной проверки защитой
 * не является (дыра BA).
 *
 * Денег этот слайс не возвращает: возврат платит эквайринг, а у службы оплаты возврата
 * нет ни одним путём. Поэтому «принять» означает **отмену чека** — всё, что от возврата
 * зависит в наших данных (товар в ту же партию EY, сторно проводок HJ, гашение обещания
 * рекомендателю GI, отзыв доступа к курсу EC), — а про сами деньги на экране сказано
 * словами (правило BN).
 */
import type { ReturnDecision, ReturnReason } from "@prisma/client";

/** Причины дословно по ТЗ: не подошло, брак, не соответствует, услуга не оказана, занятие отменено. */
export const RETURN_REASONS: ReturnReason[] = [
  "NOT_SUITABLE",
  "DEFECT",
  "NOT_AS_DESCRIBED",
  "SERVICE_NOT_PROVIDED",
  "CLASS_CANCELLED",
];

export function isReturnReason(raw: unknown): raw is ReturnReason {
  return typeof raw === "string" && (RETURN_REASONS as string[]).includes(raw);
}

/** Ответы продавца. `ACCEPTED` отменяет чек, остальные три — договорённость словами. */
export const RETURN_DECISIONS: ReturnDecision[] = [
  "ACCEPTED",
  "EXCHANGE",
  "REPAIR",
  "PARTIAL",
  "REJECTED",
];

export function isReturnDecision(raw: unknown): raw is ReturnDecision {
  return typeof raw === "string" && (RETURN_DECISIONS as string[]).includes(raw);
}

/**
 * Ответы, которые требуют слов. Отказ без причины человек читает как «нет, и всё»
 * (порог причины — тот же, что у отказа по делу); обмен, ремонт и частичный возврат
 * без слов не являются предложением вовсе: покупатель обязан прочитать, что ему дают.
 * «Принять» слов не требует — там всё сказано самим действием.
 */
export const DECISIONS_NEEDING_NOTE: ReturnDecision[] = ["EXCHANGE", "REPAIR", "PARTIAL", "REJECTED"];

export const RETURN_COMMENT_MAX = 2000;
export const RETURN_NOTE_MIN = 3;
export const RETURN_NOTE_MAX = 2000;
export const RETURN_PHOTOS_MAX = 4;
/** Срок ответа продавца — рабочими днями, тем же счётом, что сроки дел. */
export const RETURN_REPLY_BUSINESS_DAYS = 3;

export type ReturnPhoto = { url: string };

/** Фото живут в приватном корне: список хранится как `[{ url }]`, как у медиа паспорта. */
export function parseReturnPhotos(raw: unknown): ReturnPhoto[] {
  if (!Array.isArray(raw)) return [];
  const out: ReturnPhoto[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const url = (item as { url?: unknown }).url;
    if (typeof url === "string" && url.trim()) out.push({ url: url.trim() });
    if (out.length >= RETURN_PHOTOS_MAX) break;
  }
  return out;
}

/**
 * Окно подачи. Срок берётся **из снимка правил той покупки** — правка правил старые
 * покупки не трогает (дословно пункт 4 ТЗ и решение HC). Нет срока ни на одном уровне —
 * окна нет вовсе, и кнопки тоже: обещать возврат, которого продавец не обещал, нельзя.
 */
export type ReturnWindow = {
  days: number | null;
  /** Источник срока — его видно на экране: по чьим правилам считаем. */
  source: "terms" | "seller" | "legal" | null;
  until: Date | null;
  open: boolean;
};

export function returnWindow(input: {
  soldAt: Date;
  /** Срок из снимка правил покупки (`CompanyTerms.snapshot.returnDays`). */
  termsDays: number | null;
  /** Нынешняя лестница продавца (`sellerReturns`), если снимка у чека нет. */
  sellerDays: number | null;
  /** Законный минимум страны (`CountryProfile.minReturnDays`). */
  legalDays: number | null;
  now: Date;
}): ReturnWindow {
  const levels: { source: "terms" | "seller" | "legal"; days: number | null }[] = [
    { source: "terms", days: input.termsDays },
    { source: "seller", days: input.sellerDays },
    { source: "legal", days: input.legalDays },
  ];
  const named = levels.find((l) => typeof l.days === "number" && l.days > 0);
  if (!named || typeof named.days !== "number") {
    return { days: null, source: null, until: null, open: false };
  }
  const until = new Date(input.soldAt.getTime() + named.days * 86_400_000);
  return { days: named.days, source: named.source, until, open: until.getTime() > input.now.getTime() };
}

export type ReturnBlocker =
  | "not_buyer"
  | "sale_cancelled"
  | "already_requested"
  | "no_window"
  | "window_closed";

/**
 * Можно ли подать заявку. Заявка на чек ровно одна: после отказа путь дальше — спор, а
 * не вторая заявка (дословно ТЗ), а две заявки означали бы, что продавец отвечает на ту,
 * которую выбрал не покупатель (прецеденты BM, CC).
 */
export function canOpenReturn(input: {
  sale: { status: "COMPLETED" | "CANCELLED"; buyerUserId: string | null };
  viewerId: string;
  hasRequest: boolean;
  window: ReturnWindow;
}): { ok: true } | { ok: false; reason: ReturnBlocker } {
  if (input.sale.buyerUserId !== input.viewerId) return { ok: false, reason: "not_buyer" };
  if (input.sale.status !== "COMPLETED") return { ok: false, reason: "sale_cancelled" };
  if (input.hasRequest) return { ok: false, reason: "already_requested" };
  if (input.window.days === null) return { ok: false, reason: "no_window" };
  if (!input.window.open) return { ok: false, reason: "window_closed" };
  return { ok: true };
}

export type ReturnFormBlocker = "reason_invalid" | "comment_too_long" | "too_many_photos";

export function parseReturnForm(input: {
  reason: unknown;
  comment: unknown;
  photos: unknown;
}): { ok: true; value: { reason: ReturnReason; comment: string | null; photos: ReturnPhoto[] } } | { ok: false; reason: ReturnFormBlocker } {
  if (!isReturnReason(input.reason)) return { ok: false, reason: "reason_invalid" };
  const comment = typeof input.comment === "string" ? input.comment.trim() : "";
  if (comment.length > RETURN_COMMENT_MAX) return { ok: false, reason: "comment_too_long" };
  const photos = Array.isArray(input.photos) ? input.photos : [];
  if (photos.length > RETURN_PHOTOS_MAX) return { ok: false, reason: "too_many_photos" };
  return {
    ok: true,
    value: { reason: input.reason, comment: comment || null, photos: parseReturnPhotos(photos) },
  };
}

/**
 * Состояние заявки — из штампов, а не из своей колонки (приёмы AS, DJ): колонка
 * разошлась бы со штампами в первый же день.
 *
 * `overdue` — продавец молчит дольше срока. Просрочка заявку **не закрывает**: она
 * открывает покупателю дверь спора, и счётчик срока виден обеим сторонам (дословно ТЗ).
 */
export type ReturnState =
  | "waiting"
  | "overdue"
  | "accepted"
  | "offered"
  | "rejected"
  | "dispute"
  | "dispute_returned"
  | "dispute_kept";

export type ReturnRow = {
  respondBy: Date;
  decision: ReturnDecision | null;
  decidedAt: Date | null;
  disputeOpenedAt: Date | null;
  disputeOutcome: "RETURNED" | "KEPT" | null;
};

export function returnState(row: ReturnRow, now: Date): ReturnState {
  if (row.disputeOutcome === "RETURNED") return "dispute_returned";
  if (row.disputeOutcome === "KEPT") return "dispute_kept";
  if (row.disputeOpenedAt) return "dispute";
  if (row.decision === "ACCEPTED") return "accepted";
  if (row.decision === "REJECTED") return "rejected";
  if (row.decision) return "offered";
  return now.getTime() > row.respondBy.getTime() ? "overdue" : "waiting";
}

/** Ждёт ли заявка продавца — по этому числу считается значок на плитке кабинета. */
export function awaitsSeller(state: ReturnState): boolean {
  return state === "waiting" || state === "overdue";
}

export type AnswerBlocker = "not_found" | "already_answered" | "in_dispute" | "decision_invalid" | "note_required";

/**
 * Можно ли ответить. Передумать нельзя: ответ, на который покупатель уже смотрит (и, может
 * быть, уже открыл спор), переписывать нечестно — это та же причина, по которой CC не даёт
 * править материал, ушедший модератору.
 */
export function canAnswerReturn(state: ReturnState): { ok: true } | { ok: false; reason: AnswerBlocker } {
  if (state === "dispute" || state === "dispute_returned" || state === "dispute_kept") {
    return { ok: false, reason: "in_dispute" };
  }
  if (state !== "waiting" && state !== "overdue") return { ok: false, reason: "already_answered" };
  return { ok: true };
}

export function parseAnswer(input: {
  decision: unknown;
  note: unknown;
}): { ok: true; value: { decision: ReturnDecision; note: string | null } } | { ok: false; reason: AnswerBlocker } {
  if (!isReturnDecision(input.decision)) return { ok: false, reason: "decision_invalid" };
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (DECISIONS_NEEDING_NOTE.includes(input.decision) && note.length < RETURN_NOTE_MIN) {
    return { ok: false, reason: "note_required" };
  }
  return { ok: true, value: { decision: input.decision, note: note ? note.slice(0, RETURN_NOTE_MAX) : null } };
}

export type DisputeBlocker = "not_buyer" | "not_found" | "nothing_to_dispute" | "already_disputed";

/**
 * Можно ли открыть спор. ТЗ называет два повода — «продавец не ответил в срок» и
 * «покупатель не согласен с отказом». Третий добавлен сознательно: **предложение**
 * (обмен, ремонт, частичный возврат) возвратом не является, а согласия покупателя на него
 * у нас нет ни одной строкой — и запри мы эту дверь, человек, которому предложили
 * «частичный возврат один евро», остался бы без выхода.
 */
export function canOpenDispute(state: ReturnState): { ok: true } | { ok: false; reason: DisputeBlocker } {
  if (state === "dispute") return { ok: false, reason: "already_disputed" };
  if (state === "dispute_returned" || state === "dispute_kept") return { ok: false, reason: "already_disputed" };
  if (state === "overdue" || state === "rejected" || state === "offered") return { ok: true };
  return { ok: false, reason: "nothing_to_dispute" };
}
