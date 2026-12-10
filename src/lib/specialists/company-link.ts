/**
 * Привязка профиля специалиста к предприятию (слайс DD, ТЗ § «Профиль
 * специалиста и связь с кабинетом предприятия»).
 *
 * Три решения, вокруг которых собран весь слайс.
 *
 * **Без согласия человека привязки нет.** До слайса `inviteMember` заводил
 * членство сразу: предприятие вписывало чужой ник — и человек оказывался в
 * чужой команде, не нажав ничего. Для карточки это принципиально: с привязкой
 * на публичной странице человека появляется чужое имя («работает от имени
 * компании X»), а имя человека принадлежит ему. ТЗ говорит это прямо —
 * «человек подтверждает приглашение; без подтверждения привязка не создаётся».
 *
 * **Отметка компании — это два согласия, а не одно.** Человек согласился на
 * привязку, предприятие включило «может принимать заказы от имени компании».
 * Одного мало ни с какой стороны: без согласия это чужое имя на чужой
 * странице, без флага — самовольное «я от них» в карточке.
 *
 * **Занят внутренней задачей — значит занят.** ТЗ: «при назначении на
 * внутреннюю задачу компании сотрудник автоматически скрывается». Считаем по
 * **взятой** задаче (`IN_PROGRESS`), а не по назначенной: поручение на
 * следующую неделю сегодня ничего не занимает. Причина наружу не называется —
 * заказчик видит обычное «Занят», внутренние дела предприятия его не касаются.
 */

/** Сколько живёт адресное приглашение. То же число, что у ссылки-приглашения. */
export const MEMBER_INVITE_TTL_DAYS = 14;

/** Сколько ждущих приглашений разом у одного предприятия. Как у ссылок. */
export const MAX_PENDING_MEMBER_INVITES = 20;

export type MemberInviteState = "pending" | "accepted" | "declined" | "revoked" | "expired";

export function memberInviteState(
  row: {
    acceptedAt: Date | null;
    declinedAt: Date | null;
    revokedAt: Date | null;
    expiresAt: Date;
  },
  now = new Date(),
): MemberInviteState {
  // Порядок проверок — порядок силы: принятое приглашение остаётся принятым,
  // даже когда срок давно вышел, иначе строка журнала меняла бы смысл со временем.
  if (row.acceptedAt) return "accepted";
  if (row.declinedAt) return "declined";
  if (row.revokedAt) return "revoked";
  if (row.expiresAt.getTime() <= now.getTime()) return "expired";
  return "pending";
}

export function memberInviteExpiry(now = new Date()): Date {
  return new Date(now.getTime() + MEMBER_INVITE_TTL_DAYS * 24 * 3600_000);
}

/**
 * Видна ли отметка компании в публичной карточке. Три условия разом, и каждое
 * снимается своей стороной: человек уходит из команды, предприятие снимает
 * флаг, платформа снимает предприятие с витрины (надзор AR).
 */
export function companyMarkVisible(link: {
  canActForCompany: boolean;
  companyPublic: boolean;
}): boolean {
  return link.canActForCompany && link.companyPublic;
}

/**
 * Можно ли **назвать** человека преподавателем этого занятия: включённый профиль
 * специалиста (DB) плюс отметка компании (DD). Правило одно на весь проект — публичное
 * расписание, строка оценки в отзыве (FJ) и дверь личной нитки (FK) зовут его, а не
 * выписывают руками: своя копия правила в проекте уже однажды отставала (уборка AU).
 */
export function instructorNamed(link: {
  profileEnabled: boolean;
  canActForCompany: boolean;
  companyPublic: boolean;
}): boolean {
  return link.profileEnabled && companyMarkVisible(link);
}

/** Занят ли человек взятой задачей предприятия. */
export function busyWithInternalTask(statuses: readonly string[]): boolean {
  return statuses.some((s) => s === "IN_PROGRESS");
}
