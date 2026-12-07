/**
 * Правила участия в паспорте (ТЗ WPP 6 и 6.1), слайс ED — чистые, без Prisma.
 *
 * Участник паспорта — **предприятие**, которому стюард доверил названные блоки. Без этой
 * строки чужое залистованное предприятие правит паспорт с хозяином только предложением
 * правки (`ProductRevision`): правило BB не отменяется, а дополняется третьим отношением.
 */
import type { ProductBlock } from "@/lib/products/blocks";

/** Приглашение живёт две недели — тот же срок, что у приглашений в команду (фаза 10, DD). */
export const INVITE_DAYS = 14;
/** Сторож, а не норма: паспорт с двумя десятками подключённых агентств — не рабочий случай. */
export const MAX_MEMBERS = 20;
/** Ждущих приглашений на паспорт; потолок считается до записи (приём BC). */
export const MAX_PENDING_INVITES = 20;
/** Срок доступа участника, если стюард его назвал: от суток до двух лет. */
export const ACCESS_DAYS_MIN = 1;
export const ACCESS_DAYS_MAX = 730;

export type MembershipRow = {
  companyId: string;
  blocks: string[];
  expiresAt: Date | null;
  revokedAt: Date | null;
};

/**
 * Живое участие этого предприятия: не отозвано и срок не вышел. Истёкший срок гасит
 * доступ **сам**, проверкой здесь, а не прогоном: прогон мог бы не состояться, и право
 * прожило бы лишний день (дословно разбор AS).
 */
export function activeMembership(
  rows: readonly MembershipRow[],
  companyId: string,
  now: Date,
): MembershipRow | null {
  const row = rows.find((r) => r.companyId === companyId);
  if (!row) return null;
  if (row.revokedAt) return null;
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) return null;
  if (row.blocks.length === 0) return null;
  return row;
}

export type StewardInput = {
  ownerCompanyId: string | null;
  createdByCompanyId: string | null;
  publishedAt: Date | null;
};

/**
 * Кто вправе звать участников. Только стюард: хозяин паспорта, а у черновика — завёдшее
 * его предприятие.
 *
 * У **опубликованного бесхозного** паспорта приглашать некому, и это решение: там и так
 * правит любое залистованное предприятие (BB), а «подключить участника к ничьей карточке
 * мира» было бы захватом общего облака. Создатель бесхозного паспорта таким правом тоже
 * не наделяется — иначе первый заведший получал бы над ним власть без заявки на владение.
 */
export function canInviteMembers(product: StewardInput, companyId: string | null): boolean {
  if (!companyId) return false;
  if (product.ownerCompanyId) return product.ownerCompanyId === companyId;
  if (!product.publishedAt) return product.createdByCompanyId === companyId;
  return false;
}

export type InviteRow = {
  acceptedAt: Date | null;
  declinedAt: Date | null;
  revokedAt: Date | null;
  expiresAt: Date;
};

/** Приглашение, которое ещё ждёт ответа: не отвечено, не отозвано, срок не вышел. */
export function invitePending(invite: InviteRow, now: Date): boolean {
  if (invite.acceptedAt || invite.declinedAt || invite.revokedAt) return false;
  return invite.expiresAt.getTime() > now.getTime();
}

export function inviteExpiry(now: Date): Date {
  return new Date(now.getTime() + INVITE_DAYS * 24 * 3600 * 1000);
}

/**
 * Срок доступа из числа суток, названного стюардом. Пусто — доступ без срока: это не
 * ноль, а отсутствие ограничения (прецедент `passVisits = null` в DJ и ёмкости в DZ).
 */
export function accessExpiry(now: Date, days: unknown): { ok: true; at: Date | null } | { ok: false } {
  if (days === null || days === undefined || days === "") return { ok: true, at: null };
  const n = typeof days === "number" ? days : Number(String(days).trim());
  if (!Number.isInteger(n) || n < ACCESS_DAYS_MIN || n > ACCESS_DAYS_MAX) return { ok: false };
  return { ok: true, at: new Date(now.getTime() + n * 24 * 3600 * 1000) };
}

/**
 * Число суток доступа из того, что прислала форма: `null` — без ограничения. Отдельно от
 * `accessExpiry`, потому что приглашение хранит **число**, а срок считается от принятия.
 */
export function accessDaysOf(days: unknown): number | null {
  if (days === null || days === undefined || days === "") return null;
  const n = typeof days === "number" ? days : Number(String(days).trim());
  if (!Number.isInteger(n) || n < ACCESS_DAYS_MIN || n > ACCESS_DAYS_MAX) return null;
  return n;
}

export type AcceptCandidate = {
  id: string;
  displayName: string;
  /** Залистовано, не снято надзором, не удалено — и у человека есть право на паспорта. */
  eligible: boolean;
};

/**
 * Каким предприятием человек вправе войти в паспорт. Участником становится организация
 * (ТЗ 6.1), поэтому принимающий обязан назвать своё: у него их бывает несколько, и
 * выбирать за него нельзя — это выбор того, чьё имя встанет в журнал паспорта.
 */
export function acceptableCompanies(candidates: readonly AcceptCandidate[]): AcceptCandidate[] {
  return candidates.filter((c) => c.eligible);
}

export type MemberAction = "invite" | "blocks" | "revoke" | "leave";

/** Причина отзыва обязательна — тот же порог, что у причины отказа в очередях (AP). */
export const REVOKE_REASON_MIN = 3;

export function revokeReasonOk(raw: unknown): boolean {
  return typeof raw === "string" && raw.trim().length >= REVOKE_REASON_MIN;
}

/** Блоки участника словами для журнала: `general, media` читается, а `["general"]` — нет. */
export function blocksLabel(blocks: readonly ProductBlock[] | readonly string[]): string {
  return blocks.join(", ");
}
