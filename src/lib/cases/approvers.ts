/**
 * Кандидаты во вторую подпись: владельцы и сотрудники с правами в очередях
 * этого объекта. Одна реализация на действие и на страницу — иначе кнопка и
 * охранник разошлись бы в понимании того, есть ли кому утвердить.
 *
 * База читается тем же `audienceRows`, которым звонок выбирает адресатов: счёт
 * для калитки и список для звонка обязаны видеть одних и тех же людей.
 */
import type { CaseSubjectType } from "@prisma/client";
import { countApprovers, type ApproverRow } from "@/lib/cases/approval";
import { audienceRows } from "@/lib/cases/audience";
import { SUBJECT_QUEUES } from "@/lib/authz/map";

export async function approverRows(subjectType: CaseSubjectType): Promise<ApproverRow[]> {
  const rows = await audienceRows(SUBJECT_QUEUES[subjectType]);
  const out: ApproverRow[] = [];
  for (const r of rows) {
    if (r.grants.length === 0) {
      out.push({ userId: r.userId, level: null, expiresAt: null, revokedAt: r.revokedAt, role: r.role });
      continue;
    }
    for (const g of r.grants) {
      out.push({
        userId: r.userId,
        level: g.level,
        expiresAt: g.expiresAt,
        revokedAt: r.revokedAt,
        role: r.role,
      });
    }
  }
  return out;
}

export async function countOtherApprovers(
  subjectType: CaseSubjectType,
  exceptUserId: string,
  now: Date = new Date(),
): Promise<number> {
  return countApprovers(await approverRows(subjectType), exceptUserId, now);
}
