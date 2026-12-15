/**
 * Кого зовёт дело.
 *
 * До этого слайса звонок знал ровно одного адресата — **взявшего** дело: срок,
 * просрочку и ответ заявителя получал `assigneeId`, и больше никто. Из этого
 * следовали две немые дыры: новая заявка не звала никого (её замечал тот, кто
 * сам откроет очередь), а первая подпись не звала тех, кто вправе поставить
 * вторую, — дело стояло в `READY_FOR_APPROVAL`, пока утверждающий не заглянет.
 *
 * Правило «кто что может» здесь не пишется заново: его единственный автор —
 * `policy.ts` (тройка «человек × очередь × уровень», истёкший срок гасит право
 * сам). Этот модуль только подаёт политике факты из базы и отбирает адресатов.
 */
import type { CaseSubjectType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SUBJECT_QUEUES } from "@/lib/authz/map";
import {
  canAny,
  type GrantRow,
  type StaffLevel,
  type ViewerAccess,
  type ViewerRole,
} from "@/lib/authz/policy";
import type { QueueKey } from "@/lib/cases/queues";

export type AudienceRow = ViewerAccess;

/**
 * Отбор адресатов. Чистая часть: её можно проверить тестом, а живой запрос — нет.
 *
 * Исключение — не украшение: проверивший дело не вправе его утвердить, пока есть
 * кто-то ещё (правило четырёх глаз), а заявитель, подавший заявку сам, своё же
 * дело не ведёт (`caseConflict`). Звонок, зовущий туда, куда калитка не пустит,
 * хуже молчания.
 */
export function pickAudience(
  rows: AudienceRow[],
  queues: string[],
  need: StaffLevel,
  now: Date,
  exclude: readonly (string | null | undefined)[] = [],
): string[] {
  const skip = new Set(exclude.filter((x): x is string => !!x));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (skip.has(row.userId) || seen.has(row.userId)) continue;
    if (!canAny(row, queues, need, now)) continue;
    seen.add(row.userId);
    out.push(row.userId);
  }
  return out;
}

/**
 * Один читатель базы на весь слой дел: владельцы плюс сотрудники с любым правом
 * в этих очередях. Уровень и срок решает политика — здесь берутся все, у кого
 * вообще есть строка права, иначе отбор по уровню пришлось бы писать дважды.
 */
export async function audienceRows(queues: QueueKey[]): Promise<AudienceRow[]> {
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { role: { in: ["OWNER", "ADMIN"] } },
        { role: "STAFF", staffGrants: { some: { queue: { in: queues } } } },
      ],
    },
    select: {
      id: true,
      role: true,
      staffMember: { select: { revokedAt: true } },
      staffGrants: { select: { queue: true, level: true, expiresAt: true } },
    },
  });

  return users.map((u) => ({
    userId: u.id,
    role: u.role as ViewerRole,
    revokedAt: u.staffMember?.revokedAt ?? null,
    grants: u.staffGrants.map(
      (g): GrantRow => ({ queue: g.queue, level: g.level as StaffLevel, expiresAt: g.expiresAt }),
    ),
  }));
}

/** Кому звонить по делу этого типа на этом уровне. */
export async function caseAudience(
  subjectType: CaseSubjectType,
  need: StaffLevel,
  exclude: readonly (string | null | undefined)[] = [],
  now: Date = new Date(),
): Promise<string[]> {
  const queues = SUBJECT_QUEUES[subjectType];
  return pickAudience(await audienceRows(queues), queues, need, now, exclude);
}
