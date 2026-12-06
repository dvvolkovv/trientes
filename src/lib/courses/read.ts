/**
 * Чтение курса для экранов (слайс EC). Правила живут в `rules.ts`, здесь только выборки.
 */
import { prisma } from "@/lib/prisma";
import { accessState, type AccessState } from "@/lib/courses/rules";

export type LessonRow = {
  id: string;
  position: number;
  title: string;
  note: string | null;
  durationMin: number | null;
  freePreview: boolean;
  hasVideo: boolean;
};

export async function readLessons(productId: string): Promise<LessonRow[]> {
  const rows = await prisma.courseLesson.findMany({
    where: { productId },
    orderBy: { position: "asc" },
    select: { id: true, position: true, title: true, note: true, durationMin: true, freePreview: true, videoPath: true },
  });
  return rows.map((r) => ({ ...r, hasVideo: Boolean(r.videoPath) }));
}

export type ViewerAccess = {
  id: string;
  state: AccessState;
  expiresAt: Date | null;
  deviceLimit: number | null;
  revokedReason: string | null;
  companyName: string;
  devices: { id: string; label: string | null; lastSeenAt: Date; firstSeenAt: Date }[];
};

/** Доступ смотрящего к этому курсу. Нет записи — `null`: превью это не отменяет. */
export async function readViewerAccess(productId: string, userId: string | null): Promise<ViewerAccess | null> {
  if (!userId) return null;
  const row = await prisma.courseAccess.findUnique({
    where: { productId_userId: { productId, userId } },
    select: {
      id: true,
      expiresAt: true,
      revokedAt: true,
      revokedReason: true,
      deviceLimit: true,
      company: { select: { displayName: true, legalName: true } },
      devices: { orderBy: { lastSeenAt: "desc" }, select: { id: true, label: true, lastSeenAt: true, firstSeenAt: true } },
    },
  });
  if (!row) return null;
  return {
    id: row.id,
    state: accessState(row),
    expiresAt: row.expiresAt,
    deviceLimit: row.deviceLimit,
    revokedReason: row.revokedReason,
    companyName: row.company.displayName || row.company.legalName,
    devices: row.devices,
  };
}

export type MyCourseRow = {
  accessId: string;
  productId: string;
  slug: string;
  name: string;
  photo: string | null;
  companyName: string;
  state: AccessState;
  expiresAt: Date | null;
  lessons: number;
  minutes: number;
};

/** Мои курсы. Снятый надзором или слитый паспорт из списка не исчезает: доступ выдан, и
 *  человек должен понимать, что с ним. Строка просто не даст смотреть (правило DV). */
export async function readMyCourses(userId: string): Promise<MyCourseRow[]> {
  const rows = await prisma.courseAccess.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      expiresAt: true,
      revokedAt: true,
      productId: true,
      company: { select: { displayName: true, legalName: true } },
      product: {
        select: {
          slug: true,
          name: true,
          photos: true,
          lessons: { select: { durationMin: true } },
        },
      },
    },
  });
  return rows.map((r) => {
    const minutes = r.product.lessons.reduce((s, l) => s + (l.durationMin ?? 0), 0);
    const photos = Array.isArray(r.product.photos) ? (r.product.photos as unknown[]) : [];
    const first = photos.find((p) => typeof p === "string") as string | undefined;
    return {
      accessId: r.id,
      productId: r.productId,
      slug: r.product.slug,
      name: r.product.name,
      photo: first ?? null,
      companyName: r.company.displayName || r.company.legalName,
      state: accessState(r),
      expiresAt: r.expiresAt,
      lessons: r.product.lessons.length,
      minutes,
    };
  });
}

export type GrantRow = {
  id: string;
  username: string | null;
  source: "SALE" | "MANUAL";
  state: AccessState;
  expiresAt: Date | null;
  deviceLimit: number | null;
  devices: number;
  createdAt: Date;
  saleNumber: number | null;
};

/** Выданные доступы глазами продавца. */
export async function readCourseGrants(companyId: string, productId: string): Promise<GrantRow[]> {
  const rows = await prisma.courseAccess.findMany({
    where: { companyId, productId },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      source: true,
      expiresAt: true,
      revokedAt: true,
      deviceLimit: true,
      createdAt: true,
      user: { select: { username: true } },
      sale: { select: { number: true } },
      _count: { select: { devices: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    username: r.user.username,
    source: r.source,
    state: accessState(r),
    expiresAt: r.expiresAt,
    deviceLimit: r.deviceLimit,
    devices: r._count.devices,
    createdAt: r.createdAt,
    saleNumber: r.sale?.number ?? null,
  }));
}

export async function countLessons(productId: string): Promise<number> {
  return prisma.courseLesson.count({ where: { productId } });
}
