/**
 * Чтение рабочего пространства паспорта (слайс FF): заметки на блоках и люди, которых
 * можно позвать. Отделено от правил — правила чистые (`notes.ts`), здесь Prisma.
 */
import { prisma } from "@/lib/prisma";
import { NOT_DELETED } from "@/lib/soft-delete";
import { activeMembership } from "@/lib/products/members";
import { can, parsePermissions, permissionsFor } from "@/lib/company-team/permissions";
import type { ChatMember } from "@/lib/company-chat/rules";

export type NoteView = {
  id: string;
  block: string;
  body: string;
  companyId: string;
  companyName: string;
  authorUserId: string | null;
  authorName: string;
  mentions: string[];
  resolvedAt: Date | null;
  resolvedByName: string | null;
  createdAt: Date;
};

function personName(u: { username: string | null; name: string | null } | null): string {
  if (!u) return "—";
  return u.username ? `@${u.username}` : u.name ?? "—";
}

export async function readProductNotes(productId: string): Promise<NoteView[]> {
  const rows = await prisma.productNote.findMany({
    where: { productId },
    orderBy: { createdAt: "desc" },
    take: 300,
    select: {
      id: true,
      block: true,
      body: true,
      companyId: true,
      authorUserId: true,
      mentions: true,
      resolvedAt: true,
      createdAt: true,
      company: { select: { displayName: true } },
      author: { select: { username: true, name: true } },
      resolvedBy: { select: { username: true, name: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    block: r.block,
    body: r.body,
    companyId: r.companyId,
    companyName: r.company.displayName,
    authorUserId: r.authorUserId,
    authorName: personName(r.author),
    mentions: r.mentions,
    resolvedAt: r.resolvedAt,
    resolvedByName: r.resolvedBy ? personName(r.resolvedBy) : null,
    createdAt: r.createdAt,
  }));
}

/**
 * Кого можно позвать по имени: члены команды стюарда и членов подключённых организаций
 * (ED), **у которых есть право видеть паспорта**. Упоминать того, кто паспорта не видит,
 * нельзя — весть привела бы его в 404 (правило BV о значке у закрытой двери); живой
 * прогон поймал ровно это: в подсказке стоял кладовщик без права `products`.
 *
 * Себя из списка выбрасываем: `parseMentions` себя не зовёт, и чип обещал бы весть,
 * которой не будет (дословно дефект BP — чип вставлял то, чего разбор не ловил).
 *
 * Потолок — сторож: подсказка на двести имён не подсказка, а список.
 */
export async function readPassportPeople(input: {
  productId: string;
  stewardCompanyId: string | null;
  /** Кого не предлагать: сам автор заметки. */
  exceptUserId?: string | null;
}): Promise<ChatMember[]> {
  const members = await prisma.productMember.findMany({
    where: { productId: input.productId, revokedAt: null },
    select: { companyId: true, blocks: true, expiresAt: true, revokedAt: true },
  });
  const now = new Date();
  const companyIds = new Set<string>();
  if (input.stewardCompanyId) companyIds.add(input.stewardCompanyId);
  for (const row of members) {
    if (activeMembership([row], row.companyId, now)) companyIds.add(row.companyId);
  }
  if (companyIds.size === 0) return [];
  const people = await prisma.companyMember.findMany({
    where: { companyId: { in: [...companyIds] }, company: { ...NOT_DELETED } },
    select: {
      userId: true,
      role: true,
      teamRole: { select: { permissions: true } },
      user: { select: { username: true } },
    },
    take: 120,
  });
  const seen = new Set<string>();
  const out: ChatMember[] = [];
  for (const p of people) {
    if (seen.has(p.userId)) continue;
    if (input.exceptUserId && p.userId === input.exceptUserId) continue;
    const perms = permissionsFor({
      role: p.role,
      rolePermissions: p.teamRole ? parsePermissions(p.teamRole.permissions) : null,
    });
    if (!can(perms, "products", "VIEW")) continue;
    seen.add(p.userId);
    out.push({ userId: p.userId, username: p.user.username });
  }
  return out.slice(0, 60);
}

/** Живых (незакрытых) заметок на паспорт — для потолка. */
export function countOpenNotes(productId: string): Promise<number> {
  return prisma.productNote.count({ where: { productId, resolvedAt: null } });
}

/** Заметок этого предприятия за сутки — для потолка; счёт до работы (приём BC). */
export function countTodayNotes(companyId: string): Promise<number> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return prisma.productNote.count({ where: { companyId, createdAt: { gte: since } } });
}
