import type { CaseSubjectType } from "@prisma/client";

/**
 * Правило четырёх глаз: проверил один, утвердил другой.
 *
 * Оговорка, без которой правило ломает систему: оно требует двух живых людей.
 * Останься в системе один сотрудник — одобрение заблокировалось бы навсегда.
 * Поэтому единственный сотрудник решение проводит, но с отметкой `soleSignOff`,
 * и в журнале это написано словами. Молчаливое послабление было бы хуже
 * отсутствия правила.
 */

export type ApproverRow = {
  userId: string;
  /** Уровень в очереди дела; `null` — гранта нет (владелец). */
  level: "VIEW" | "HANDLE" | "APPROVE" | null;
  expiresAt: Date | null;
  /** Отзыв доступа сотрудника. */
  revokedAt: Date | null;
  role: "USER" | "STAFF" | "OWNER" | "ADMIN";
};

/**
 * Сколько людей, кроме проверившего, вправе поставить вторую подпись **в этой
 * очереди**. Прежде считались все `ADMIN` подряд, и правило четырёх глаз было
 * декорацией: три записи одного владельца выглядели как три человека, а
 * сотрудник с правом «ведёт» засчитывался утверждающим.
 */
export function countApprovers(rows: ApproverRow[], reviewedById: string, now: Date): number {
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.userId === reviewedById) continue;
    if (r.revokedAt) continue;
    const owner = r.role === "OWNER" || r.role === "ADMIN";
    if (!owner) {
      if (r.role !== "STAFF") continue;
      if (r.level !== "APPROVE") continue;
      if (r.expiresAt && r.expiresAt.getTime() <= now.getTime()) continue;
    }
    seen.add(r.userId);
  }
  return seen.size;
}

/**
 * Типы дел, которым вторая подпись не нужна (слайс GY).
 *
 * Правило четырёх глаз охраняет **публикацию и выдачу прав**: одобрение ставит объект
 * на витрину или отдаёт кому-то карточку. Закрытие обращения в поддержку не публикует
 * ничего — оно ровно «мы ответили». Требуй двух людей, и смена из одного человека не
 * закроет ни одного обращения, то есть правило станет запретом на работу.
 *
 * Это не молчаливый обход: признак назван, стоит рядом с самим правилом и накрыт
 * тестом — иначе следующий тип дела проскользнул бы сюда без разбора.
 */
export const SINGLE_SIGN_OFF: CaseSubjectType[] = ["SUPPORT"];

export function needsSecondSignature(subjectType: CaseSubjectType): boolean {
  return !SINGLE_SIGN_OFF.includes(subjectType);
}

export type ApprovalBlocker =
  | "checks_pending"
  | "documents_resubmit"
  | "not_reviewed"
  | "same_person"
  /** Не прошли сутки на отмену у смены кошелька (слайс IZ). */
  | "cooling_off";

export type ApprovalInput = {
  /** Обязательных пунктов листа без ответа. */
  requiredPending: number;
  /** Документов, по которым запрошена новая присылка. */
  resubmitDocs: number;
  /** Первая подпись: кто проверил. */
  reviewedById: string | null;
  /** Кто сейчас нажимает «Одобрить». */
  meId: string;
  /** Сотрудников, способных поставить вторую подпись, кроме проверившего. */
  otherApproversCount: number;
  /** Тип дела, которому второй подписи не нужно (`SINGLE_SIGN_OFF`). */
  singleSignOff?: boolean;
  /** Раньше этого мига одобрить нельзя (смена кошелька, слайс IZ); `null` — ждать нечего. */
  notBefore?: Date | null;
  now?: Date;
};

export function approvalBlockers(input: ApprovalInput): ApprovalBlocker[] {
  const out: ApprovalBlocker[] = [];
  if (input.requiredPending > 0) out.push("checks_pending");
  if (input.resubmitDocs > 0) out.push("documents_resubmit");
  if (input.notBefore && input.notBefore.getTime() > (input.now ?? new Date()).getTime()) {
    out.push("cooling_off");
  }
  if (!input.reviewedById) out.push("not_reviewed");
  // Сам себя утвердить нельзя — но только пока есть кому утвердить вместо тебя
  // и пока решение вообще требует двух подписей.
  else if (
    !input.singleSignOff &&
    input.reviewedById === input.meId &&
    input.otherApproversCount > 0
  ) {
    out.push("same_person");
  }
  return out;
}

export function canApprove(input: ApprovalInput): boolean {
  return approvalBlockers(input).length === 0;
}

/**
 * Утверждение проходит одним лицом: проверивший и утвердивший — один человек, и
 * второго в системе не было. У дел `SINGLE_SIGN_OFF` отметка не ставится вовсе:
 * второй сотрудник есть, он просто не требуется, и «второго не было» было бы
 * неправдой в журнале.
 */
export function isSoleSignOff(input: ApprovalInput): boolean {
  return (
    !input.singleSignOff &&
    !!input.reviewedById &&
    input.reviewedById === input.meId &&
    input.otherApproversCount === 0
  );
}

/**
 * Отказ второй подписи не требует: он ничего не публикует, а заявитель может
 * подать заново. Держать годную заявку в ожидании второго сотрудника хуже.
 * Единственное требование — внятная причина, порог тот же, что у старых экранов.
 */
export const REJECT_REASON_MIN = 3;

export function rejectBlockers(reason: string): "reason_too_short"[] {
  return reason.trim().length < REJECT_REASON_MIN ? ["reason_too_short"] : [];
}

/**
 * У каких дел причина обязательна и при утверждении. Сейчас это только спор о возврате:
 * решение платформы читают обе стороны, и «подтверждено» без слов не объясняет им ничего
 * (слайс HN). У прочих дел утверждение ничего не объясняет — объект сам меняется на
 * витрине, — и требовать слова значило бы просить их впустую.
 *
 * Правило живёт рядом с остальными правилами подписи: экран рисует поле причины там, где
 * действие его потребует, иначе нажатие упирается в тупик (правила BI и BG).
 */
export function approveNeedsReason(subjectType: CaseSubjectType): boolean {
  return subjectType === "RETURN_DISPUTE" || subjectType === "AML_SIGNAL";
}
