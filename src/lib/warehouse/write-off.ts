/**
 * Акт списания — чистые правила (слайс JQ). Решения, принятые 29.12.2026:
 *
 * - Причины — закрытый список, своих у продавца нет: «прочее» требует слов, иначе через
 *   год акт ничего не объясняет (правило AP о «не применимо» без причины).
 * - Утверждение вторым человеком нужно при недостаче (товара нет, и это надо подтвердить
 *   глазами другого) и при сумме по себестоимости выше `WRITE_OFF_LIMIT_EUR`. Сумму,
 *   которую измерить нечем — себестоимость не названа или в другой валюте, — считаем
 *   выше порога: курса мы не выдумываем (CK, CL, EI), а молчание данных не должно
 *   открывать дверь (fail-closed, правило BE).
 * - Возврат поставщику — тот же акт со своей причиной: товар уходит со склада так же, а
 *   в учёте это долг поставщика, а не потеря.
 */

export const WRITE_OFF_REASONS = [
  "damaged",
  "expired",
  "recalled",
  "lost",
  "shortage",
  "own_use",
  "sample",
  "return_supplier",
  "other",
] as const;
export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number];

/** Порог утверждения в евро. Решение владельца 29.12.2026. */
export const WRITE_OFF_LIMIT_EUR = 50;
export const WRITE_OFF_LIMIT_CURRENCY = "EUR";
export const NOTE_MIN = 3;
export const NOTE_MAX = 500;

export type HoldReason = "shortage" | "over_limit" | "cost_unknown" | "currency";

export function isWriteOffReason(value: string): value is WriteOffReason {
  return (WRITE_OFF_REASONS as readonly string[]).includes(value);
}

export type WriteOffInput = {
  reason: string;
  note: string;
  qtyRaw: string;
  supplierId: string | null;
};

export type WriteOffInputReason =
  | "reason_invalid"
  | "note_required"
  | "note_too_long"
  | "qty_invalid"
  | "supplier_required";

export function parseWriteOff(
  input: WriteOffInput,
): { ok: true; reason: WriteOffReason; note: string | null; qty: number } | { ok: false; reason: WriteOffInputReason } {
  if (!isWriteOffReason(input.reason)) return { ok: false, reason: "reason_invalid" };
  const note = input.note.trim();
  if (note.length > NOTE_MAX) return { ok: false, reason: "note_too_long" };
  // «Прочее» без слов через год ничего не объясняет, а недостача без слов — это пропажа
  // без единого обстоятельства (правило AP о «не применимо» без причины).
  if ((input.reason === "other" || input.reason === "shortage") && note.length < NOTE_MIN) {
    return { ok: false, reason: "note_required" };
  }
  const raw = input.qtyRaw.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(raw)) return { ok: false, reason: "qty_invalid" };
  const qty = Math.round(Number(raw) * 1000) / 1000;
  if (!(qty > 0)) return { ok: false, reason: "qty_invalid" };
  if (input.reason === "return_supplier" && !input.supplierId) return { ok: false, reason: "supplier_required" };
  return { ok: true, reason: input.reason, note: note || null, qty };
}

/** Сумма акта по себестоимости или `null`, если её не измерить. */
export function writeOffValue(qty: number, unitCost: number | null, currency: string | null): number | null {
  if (unitCost === null || !currency) return null;
  return Math.round(qty * unitCost * 100) / 100;
}

/** Нужен ли второй человек и почему. `null` — акт проводится сразу. */
export function holdReasonFor(input: {
  reason: WriteOffReason;
  qty: number;
  unitCost: number | null;
  costCurrency: string | null;
}): HoldReason | null {
  if (input.reason === "shortage") return "shortage";
  // Возврат поставщику — не потеря: товар уходит туда, откуда пришёл, и поставщик его
  // принимает. Порог стоит против тихой пропажи, а здесь вторая сторона есть.
  if (input.reason === "return_supplier") return null;
  const value = writeOffValue(input.qty, input.unitCost, input.costCurrency);
  if (value === null) return "cost_unknown";
  if (input.costCurrency !== WRITE_OFF_LIMIT_CURRENCY) return "currency";
  return value > WRITE_OFF_LIMIT_EUR ? "over_limit" : null;
}

/**
 * Кто вправе решить ждущий акт. Автор — нет, пока есть кто-то ещё с правом на склады.
 * Если такого нет вовсе (владелец ведёт магазин один), владелец утверждает сам, и это
 * записывается (`soleSignOff`) — молчаливое послабление было бы хуже отсутствия правила
 * (приём AP).
 */
export function decisionAllowed(input: {
  deciderId: string;
  authorId: string | null;
  deciderCanEdit: boolean;
  deciderIsOwner: boolean;
  otherEligible: number;
}): { ok: true; sole: boolean } | { ok: false; reason: "forbidden" | "own_write_off" } {
  if (!input.deciderCanEdit) return { ok: false, reason: "forbidden" };
  if (input.authorId !== input.deciderId) return { ok: true, sole: false };
  if (input.deciderIsOwner && input.otherEligible === 0) return { ok: true, sole: true };
  return { ok: false, reason: "own_write_off" };
}

export type WriteOffLedger =
  | { kind: "pending" }
  | { kind: "returned" }
  | { kind: "loss" }
  | { kind: "supplier" };

/**
 * Как движение акта ложится в журнал проводок (слайс HJ). Расход по ждущему акту —
 * карантин, а не потеря; отказ вернул товар встречным приходом, и обе строки учёта не
 * меняют; утверждённая потеря идёт в недостачи, возврат поставщику — в расчёты с ним.
 */
export function writeOffLedger(input: {
  status: "PENDING" | "DONE" | "REJECTED";
  reason: string;
}): WriteOffLedger {
  if (input.status === "PENDING") return { kind: "pending" };
  if (input.status === "REJECTED") return { kind: "returned" };
  return input.reason === "return_supplier" ? { kind: "supplier" } : { kind: "loss" };
}
