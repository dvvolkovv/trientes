/**
 * Два звонка, которых у слоя дел не было: «заявка пришла» и «дело ждёт второй
 * подписи».
 *
 * Прежде дело звонило только взявшему (срок, просрочка, ответ заявителя), и
 * сотрудник, которому выдали право утверждать, не узнавал ни о новой заявке, ни
 * о том, что первая подпись уже стоит. Живой случай 15 декабря: дело POINT
 * «ALTA» заведено в 19:44, проверено в 19:46 — и второй подписывающий не получил
 * ничего, потому что звонка такого вида в проекте не существовало.
 *
 * Правила звонка те же, что у прежних поводов: один на (человек, повод, дело),
 * пока не прочитан, и сбой звонка работу не роняет (прецеденты `ensureCase` AN
 * и `logCompanyAction` BE) — заявка человека дороже строки в колокольчике.
 */
import type { CaseSubjectType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { raiseAndNotify } from "@/lib/cases/admin-notify";
import { caseAudience } from "@/lib/cases/audience";
import { caseConflict } from "@/lib/authz/conflict";
import { queueOfSubject } from "@/lib/cases/queues";

type CaseFacts = {
  caseId: string;
  subjectType: CaseSubjectType;
  subjectId: string;
  title: string;
  applicantUserId: string | null;
};

type OpenedInput = CaseFacts & {
  /** Дело вернулось в очередь повторной подачей, а не заведено впервые. */
  reopened?: boolean;
};

/**
 * Связанного с объектом не зовём. Право у человека есть, а действие ему всё
 * равно откажет (`caseConflict`), и звонок «нужна ваша подпись» обещал бы
 * кнопку, которая не нажимается.
 *
 * Найдено живым прогоном 15 декабря на настоящем деле: у точки «ALTA» второй
 * утверждающий состоит в команде самого предприятия — пуш позвал бы его к
 * двери, которую платформа ему верно закрывает.
 */
async function withoutConflicted(ids: string[], facts: CaseFacts): Promise<string[]> {
  const out: string[] = [];
  for (const userId of ids) {
    const conflict = await caseConflict({
      caseId: facts.caseId,
      subjectType: facts.subjectType,
      subjectId: facts.subjectId,
      applicantUserId: facts.applicantUserId,
      userId,
    });
    if (!conflict) out.push(userId);
  }
  return out;
}

/**
 * Новая заявка в очереди — тем, кто вправе её **вести** (`HANDLE`): звонок зовёт
 * действовать, а наблюдателю с `VIEW` делать нечего. Заявитель исключён: своё же
 * дело он не ведёт, и калитка его туда не пустит.
 */
export async function callCaseOpened(input: OpenedInput): Promise<void> {
  try {
    const rights = await caseAudience(input.subjectType, "HANDLE", [input.applicantUserId]);
    const to = await withoutConflicted(rights, input);
    const queue = queueOfSubject(input.subjectType)?.key ?? input.subjectType;
    for (const userId of to) {
      await raiseAndNotify({
        userId,
        kind: "CASE_OPENED",
        caseId: input.caseId,
        title: input.title,
        body: input.reopened ? `Resubmitted · queue: ${queue}` : `Queue: ${queue}`,
      });
    }
  } catch (err) {
    console.error("[case-bell] failed to call on open", input.caseId, err);
  }
}

/**
 * Первая подпись поставлена — зовём тех, кто вправе поставить вторую в **этой**
 * очереди, кроме самого проверившего. Некому — звонка нет вовсе: единственный
 * проверяющий утвердит дело один (`soleSignOff`), и звать его самого незачем.
 */
export async function callReadyForApproval(
  input: CaseFacts & { reviewedById: string },
): Promise<void> {
  try {
    const rights = await caseAudience(input.subjectType, "APPROVE", [
      input.reviewedById,
      input.applicantUserId,
    ]);
    const to = await withoutConflicted(rights, input);
    if (to.length === 0) return;
    const reviewer = await prisma.user.findUnique({
      where: { id: input.reviewedById },
      select: { username: true, name: true },
    });
    const who = reviewer?.username ? `@${reviewer.username}` : (reviewer?.name ?? "a colleague");
    for (const userId of to) {
      await raiseAndNotify({
        userId,
        kind: "CASE_READY_FOR_APPROVAL",
        caseId: input.caseId,
        title: input.title,
        body: `Checked by ${who} — the second signature is yours to give`,
      });
    }
  } catch (err) {
    console.error("[case-bell] failed to call on review", input.caseId, err);
  }
}
