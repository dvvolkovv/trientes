/**
 * Чтение согласования блоков (слайс EE). Правила чистые (`approval.ts`), здесь — Prisma.
 */
import { prisma } from "@/lib/prisma";
import { activeApprovers, blocksUnderApproval, parseDecisions, parsePatch, stepsFor } from "@/lib/products/approval";
import type { ProductBlock } from "@/lib/products/blocks";

export type ApproverView = {
  id: string;
  userId: string;
  username: string | null;
  name: string | null;
  block: string;
  step: number;
  selfApprove: boolean;
  expiresAt: Date | null;
  revokedAt: Date | null;
  revokeReason: string | null;
  live: boolean;
  createdAt: Date;
};

export async function readBlockApprovers(productId: string): Promise<ApproverView[]> {
  const rows = await prisma.productBlockApprover.findMany({
    where: { productId },
    orderBy: [{ block: "asc" }, { step: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      userId: true,
      block: true,
      step: true,
      selfApprove: true,
      expiresAt: true,
      revokedAt: true,
      revokeReason: true,
      createdAt: true,
      user: { select: { username: true, name: true, firstName: true, lastName: true } },
    },
  });
  const now = new Date();
  const live = new Set(
    activeApprovers(
      rows.map((r) => ({ ...r, block: r.block })),
      now,
    ).map((r) => `${r.block}:${r.userId}`),
  );
  return rows.map((r) => ({
    id: r.id,
    userId: r.userId,
    username: r.user.username,
    name: r.user.name ?? ([r.user.firstName, r.user.lastName].filter(Boolean).join(" ") || null),
    block: r.block,
    step: r.step,
    selfApprove: r.selfApprove,
    expiresAt: r.expiresAt,
    revokedAt: r.revokedAt,
    revokeReason: r.revokeReason,
    live: live.has(`${r.block}:${r.userId}`),
    createdAt: r.createdAt,
  }));
}

/** Живые полномочия этого паспорта — то, по чему решается, есть ли у блока очередь. */
export async function readLiveApprovers(productId: string) {
  const rows = await prisma.productBlockApprover.findMany({
    where: { productId, revokedAt: null },
    select: { userId: true, block: true, step: true, selfApprove: true, expiresAt: true, revokedAt: true },
  });
  const live = activeApprovers(rows, new Date());
  return { live, blocks: blocksUnderApproval(live) as ProductBlock[] };
}

export type ChangeView = {
  id: string;
  block: string;
  status: string;
  step: number;
  patch: { field: string; before?: unknown; after: unknown }[];
  decisions: ReturnType<typeof parseDecisions>;
  comment: string | null;
  aiVerdict: string | null;
  authorName: string;
  authorUserId: string;
  companyName: string;
  createdAt: Date;
  closedAt: Date | null;
  /** Шаги очереди блока на сейчас — чтобы показать «шаг 1 из 2». */
  steps: number[];
};

export async function readBlockChanges(productId: string, opts?: { pendingOnly?: boolean }): Promise<ChangeView[]> {
  const rows = await prisma.productBlockChange.findMany({
    where: { productId, ...(opts?.pendingOnly ? { status: "PENDING" } : {}) },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      block: true,
      status: true,
      step: true,
      patch: true,
      decisions: true,
      comment: true,
      aiVerdict: true,
      createdAt: true,
      closedAt: true,
      userId: true,
      user: { select: { username: true, name: true } },
      company: { select: { displayName: true } },
    },
  });
  const { live } = await readLiveApprovers(productId);
  return rows.map((r) => ({
    id: r.id,
    block: r.block,
    status: r.status,
    step: r.step,
    patch: parsePatch(r.patch),
    decisions: parseDecisions(r.decisions),
    comment: r.comment,
    aiVerdict: r.aiVerdict,
    authorUserId: r.userId,
    authorName: r.user.name ?? (r.user.username ? `@${r.user.username}` : ""),
    companyName: r.company.displayName,
    createdAt: r.createdAt,
    closedAt: r.closedAt,
    steps: stepsFor(live, r.block),
  }));
}

export type VersionView = {
  id: string;
  block: string;
  version: number;
  hash: string;
  prevHash: string | null;
  snapshot: Record<string, unknown>;
  approvals: ReturnType<typeof parseDecisions>;
  aiVerdict: string | null;
  authorName: string;
  companyName: string | null;
  createdAt: Date;
};

export async function readBlockVersions(productId: string, limit = 100): Promise<VersionView[]> {
  const rows = await prisma.productBlockVersion.findMany({
    where: { productId },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      block: true,
      version: true,
      hash: true,
      prevHash: true,
      snapshot: true,
      approvals: true,
      aiVerdict: true,
      createdAt: true,
      author: { select: { username: true, name: true } },
      company: { select: { displayName: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    block: r.block,
    version: r.version,
    hash: r.hash,
    prevHash: r.prevHash,
    snapshot: (r.snapshot ?? {}) as Record<string, unknown>,
    approvals: parseDecisions(r.approvals),
    aiVerdict: r.aiVerdict,
    authorName: r.author?.name ?? (r.author?.username ? `@${r.author.username}` : ""),
    companyName: r.company?.displayName ?? null,
    createdAt: r.createdAt,
  }));
}

/** Сколько заявок ждёт решения **этого** человека — значок на плитке и в списке. */
export async function countChangesAwaiting(userId: string): Promise<number> {
  const seats = await prisma.productBlockApprover.findMany({
    where: { userId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { productId: true, block: true, step: true, selfApprove: true },
  });
  if (seats.length === 0) return 0;
  const rows = await prisma.productBlockChange.findMany({
    where: { status: "PENDING", productId: { in: [...new Set(seats.map((s) => s.productId))] } },
    select: { productId: true, block: true, step: true, userId: true },
  });
  return rows.filter((c) =>
    seats.some(
      (s) =>
        s.productId === c.productId &&
        s.block === c.block &&
        s.step === c.step &&
        (c.userId !== userId || s.selfApprove),
    ),
  ).length;
}
