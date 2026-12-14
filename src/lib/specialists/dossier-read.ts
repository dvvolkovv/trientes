/**
 * Чтение закрытого досье (слайс DF): свои бумаги, запросы предприятий, журнал
 * просмотров и досье глазами нанимателя.
 *
 * Одно место на все поверхности — правило видимости при этом живёт чистой
 * функцией (`docVisibleTo`), а условия запроса её ускоряют (приём `offerVisible`
 * в BC и `visibleOnMap` в DB).
 */

import { prisma } from "@/lib/prisma";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { can, parsePermissions, permissionsFor } from "@/lib/company-team/permissions";
import {
  DOSSIER_VIEW_WINDOW_MS,
  requestButtonVisible,
  requestRefusal,
  type AccessRow,
  type AccessScope,
  type AccessStatus,
  type DossierKind,
  isDossierKind,
} from "@/lib/specialists/dossier";

export type DossierDoc = {
  id: string;
  kind: DossierKind;
  kindCustom: string | null;
  title: string | null;
  fileName: string | null;
  filename: string | null;
  size: number | null;
  mime: string | null;
  linkUrl: string | null;
  issuer: string | null;
  issuedOn: Date | null;
  expiresOn: Date | null;
  createdAt: Date;
};

const DOC_SELECT = {
  id: true,
  kind: true,
  kindCustom: true,
  title: true,
  fileName: true,
  filename: true,
  size: true,
  mime: true,
  linkUrl: true,
  issuer: true,
  issuedOn: true,
  expiresOn: true,
  createdAt: true,
} as const;

type DocRow = {
  id: string;
  kind: string;
  kindCustom: string | null;
  title: string | null;
  fileName: string | null;
  filename: string | null;
  size: number | null;
  mime: string | null;
  linkUrl: string | null;
  issuer: string | null;
  issuedOn: Date | null;
  expiresOn: Date | null;
  createdAt: Date;
};

/**
 * Строка базы → бумага. Негодный вид читается как «прочее»: вид мог исчезнуть
 * из реестра, а бумага в досье человека от этого не должна пропадать (правило
 * терпимого чтения JSONB в AO).
 */
function toDoc(row: DocRow): DossierDoc {
  return { ...row, kind: isDossierKind(row.kind) ? row.kind : "other" };
}

export async function readOwnDocs(userId: string): Promise<DossierDoc[]> {
  const rows = await prisma.specialistDocument.findMany({
    where: { userId },
    select: DOC_SELECT,
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(toDoc);
}

export type DossierAccessView = {
  id: string;
  status: AccessStatus;
  scope: AccessScope;
  blocked: boolean;
  note: string | null;
  requestedAt: Date;
  decidedAt: Date | null;
  documentIds: string[];
  company: { id: string; name: string; logoUrl: string | null };
  requestedBy: { username: string | null; name: string | null } | null;
  /** Сколько бумаг открыто этому предприятию прямо сейчас. */
  openDocs: number;
};

const ACCESS_SELECT = {
  id: true,
  status: true,
  scope: true,
  blocked: true,
  note: true,
  requestedAt: true,
  decidedAt: true,
  documents: { select: { documentId: true } },
  company: { select: { id: true, displayName: true, logoUrl: true } },
  requestedBy: { select: { username: true, firstName: true, lastName: true, name: true } },
} as const;

type AccessRowDb = {
  id: string;
  status: string;
  scope: string;
  blocked: boolean;
  note: string | null;
  requestedAt: Date;
  decidedAt: Date | null;
  documents: { documentId: string }[];
  company: { id: string; displayName: string; logoUrl: string | null };
  requestedBy: { username: string | null; firstName: string | null; lastName: string | null; name: string | null } | null;
};

function toAccessView(row: AccessRowDb, totalDocs: number): DossierAccessView {
  const documentIds = row.documents.map((d) => d.documentId);
  const live = row.status === "GRANTED";
  return {
    id: row.id,
    status: row.status as AccessStatus,
    scope: row.scope as AccessScope,
    blocked: row.blocked,
    note: row.note,
    requestedAt: row.requestedAt,
    decidedAt: row.decidedAt,
    documentIds,
    company: { id: row.company.id, name: row.company.displayName, logoUrl: row.company.logoUrl },
    requestedBy: row.requestedBy
      ? {
          username: row.requestedBy.username,
          name:
            [row.requestedBy.firstName, row.requestedBy.lastName].filter(Boolean).join(" ").trim() ||
            row.requestedBy.name,
        }
      : null,
    openDocs: live ? (row.scope === "ALL" ? totalDocs : documentIds.length) : 0,
  };
}

/** Запросы и доступы, которые видит сам человек. */
export async function readOwnAccesses(userId: string, totalDocs: number): Promise<DossierAccessView[]> {
  const rows = await prisma.dossierAccess.findMany({
    where: { specialistUserId: userId },
    select: ACCESS_SELECT,
    orderBy: [{ requestedAt: "desc" }],
  });
  return rows.map((row) => toAccessView(row as AccessRowDb, totalDocs));
}

export type DossierViewLogRow = {
  id: string;
  companyName: string;
  viewerName: string;
  docTitle: string | null;
  docKind: DossierKind | null;
  lastAt: Date;
  count: number;
};

/** Сколько строк журнала читает человек: столько и отдаём. */
export const DOSSIER_VIEW_LOG_PAGE = 100;

/** «Кто и когда смотрел досье» — прямое требование ТЗ. */
export async function readViewLog(userId: string): Promise<DossierViewLogRow[]> {
  const rows = await prisma.dossierView.findMany({
    where: { access: { specialistUserId: userId } },
    select: {
      id: true,
      lastAt: true,
      count: true,
      access: { select: { company: { select: { displayName: true } } } },
      viewer: { select: { username: true, firstName: true, lastName: true, name: true } },
      document: { select: { kind: true, kindCustom: true, title: true } },
    },
    orderBy: { lastAt: "desc" },
    take: DOSSIER_VIEW_LOG_PAGE,
  });
  return rows.map((row) => ({
    id: row.id,
    companyName: row.access.company.displayName,
    viewerName:
      [row.viewer?.firstName, row.viewer?.lastName].filter(Boolean).join(" ").trim() ||
      row.viewer?.name ||
      (row.viewer?.username ? `@${row.viewer.username}` : ""),
    docTitle: row.document ? row.document.title ?? row.document.kindCustom ?? null : null,
    docKind: row.document ? (isDossierKind(row.document.kind) ? row.document.kind : "other") : null,
    lastAt: row.lastAt,
    count: row.count,
  }));
}

/** Строка доступа как её читают правила. */
export async function readAccessRow(
  companyId: string,
  specialistUserId: string,
): Promise<(AccessRow & { id: string }) | null> {
  const row = await prisma.dossierAccess.findUnique({
    where: { companyId_specialistUserId: { companyId, specialistUserId } },
    select: { id: true, status: true, scope: true, blocked: true, documents: { select: { documentId: true } } },
  });
  if (!row) return null;
  return {
    id: row.id,
    status: row.status as AccessStatus,
    scope: row.scope as AccessScope,
    blocked: row.blocked,
    documentIds: row.documents.map((d) => d.documentId),
  };
}

/** Суточный счёт запросов предприятия — считается **до** работы (приём BC). */
export async function countRequestsToday(companyId: string, now = new Date()): Promise<number> {
  return prisma.dossierAccess.count({
    where: { companyId, requestedAt: { gte: new Date(now.getTime() - 86_400_000) } },
  });
}

/** Прошло ли предприятие модерацию и не снято ли надзором. */
export async function companyIsLive(companyId: string): Promise<boolean> {
  const row = await prisma.company.findFirst({ where: { id: companyId, ...PUBLIC_COMPANY }, select: { id: true } });
  return row !== null;
}

export type CompanyDossierRow = {
  accessId: string;
  status: AccessStatus;
  scope: AccessScope;
  blocked: boolean;
  requestedAt: Date;
  decidedAt: Date | null;
  openDocs: number;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  skills: string[];
};

/** Запросы и открытые досье предприятия. */
export async function readCompanyDossiers(companyId: string): Promise<CompanyDossierRow[]> {
  const rows = await prisma.dossierAccess.findMany({
    where: { companyId },
    select: {
      id: true,
      status: true,
      scope: true,
      blocked: true,
      requestedAt: true,
      decidedAt: true,
      documents: { select: { documentId: true } },
      specialist: {
        select: {
          username: true,
          firstName: true,
          lastName: true,
          name: true,
          image: true,
          // Профессии — его направлений (слайс GF): набора у профиля больше нет,
          // и второй автор того же факта тут не нужен.
          specialistServices: {
            where: { status: { in: ["ACTIVE", "PAUSED"] } },
            select: { skill: true },
          },
          _count: { select: { specialistDocuments: true } },
        },
      },
    },
    orderBy: [{ requestedAt: "desc" }],
  });
  return rows
    .filter((row) => row.specialist.username !== null)
    .map((row) => ({
      accessId: row.id,
      status: row.status as AccessStatus,
      scope: row.scope as AccessScope,
      blocked: row.blocked,
      requestedAt: row.requestedAt,
      decidedAt: row.decidedAt,
      openDocs:
        row.status === "GRANTED"
          ? row.scope === "ALL"
            ? row.specialist._count.specialistDocuments
            : row.documents.length
          : 0,
      username: row.specialist.username as string,
      displayName:
        [row.specialist.firstName, row.specialist.lastName].filter(Boolean).join(" ").trim() ||
        row.specialist.name ||
        (row.specialist.username as string),
      avatarUrl: row.specialist.image,
      skills: [...new Set(row.specialist.specialistServices.map((x) => x.skill))],
    }));
}

/**
 * Запись просмотра. Огрубляется до часа: повтор того же документа тем же
 * человеком обновляет строку и счётчик, а не плодит их (приём биения дела AN и
 * `lastUsedAt` в CL) — иначе пролистанный pdf дал бы двадцать строк «смотрел».
 *
 * Сбой записи просмотр не роняет: открытая бумага дороже строки журнала
 * (прецеденты `ensureCase` в AN и `logCompanyAction` в BE).
 */
export async function recordDossierView(
  accessId: string,
  viewerUserId: string,
  documentId: string | null,
  now = new Date(),
): Promise<void> {
  try {
    const fresh = await prisma.dossierView.findFirst({
      where: {
        accessId,
        viewerUserId,
        documentId,
        lastAt: { gte: new Date(now.getTime() - DOSSIER_VIEW_WINDOW_MS) },
      },
      select: { id: true },
      orderBy: { lastAt: "desc" },
    });
    if (fresh) {
      await prisma.dossierView.update({
        where: { id: fresh.id },
        data: { lastAt: now, count: { increment: 1 } },
      });
      return;
    }
    await prisma.dossierView.create({
      data: { accessId, viewerUserId, documentId, firstAt: now, lastAt: now, count: 1 },
    });
  } catch (error) {
    console.error("dossier_view_log_failed", accessId, error);
  }
}

export type HiringCompanyRow = {
  id: string;
  name: string;
  state: "none" | "requested" | "granted" | "denied";
};

export type HiringGate = {
  /** Показывать ли кнопку на публичной карточке вовсе. */
  visible: boolean;
  /** Просить нельзя прямо сейчас: суточный потолок у всех подходящих предприятий. */
  blocked: boolean;
  companies: HiringCompanyRow[];
};

const NO_HIRING: HiringGate = { visible: false, blocked: false, companies: [] };

/**
 * Предприятия смотрящего, от имени которых он вправе спросить досье (слайс DF).
 *
 * Берём только залистованные и не снятые надзором (правило BI об отправке
 * заказа предприятию платформы) и только те, где у человека есть право
 * `hiring`. Решение «видна ли кнопка» считает чистая `requestButtonVisible` —
 * здесь лишь чтение.
 */
export async function readHiringCompanies(
  viewerId: string,
  specialistUserId: string,
): Promise<HiringGate> {
  if (viewerId === specialistUserId) return NO_HIRING;
  const members = await prisma.companyMember.findMany({
    where: { userId: viewerId, company: PUBLIC_COMPANY },
    select: {
      role: true,
      teamRole: { select: { permissions: true } },
      company: { select: { id: true, displayName: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  if (members.length === 0) return NO_HIRING;

  const perms = members.map((m) => ({
    id: m.company.id,
    name: m.company.displayName,
    permissions: permissionsFor({
      role: m.role,
      rolePermissions: m.teamRole ? parsePermissions(m.teamRole.permissions) : null,
    }),
  }));
  const seeing = perms.filter((p) => can(p.permissions, "hiring", "VIEW"));
  if (seeing.length === 0) return NO_HIRING;

  const docs = await prisma.specialistDocument.count({ where: { userId: specialistUserId } });
  const rows: HiringCompanyRow[] = [];
  let visible = false;
  let eligible = 0;
  let limited = 0;

  for (const p of seeing) {
    const access = await readAccessRow(p.id, specialistUserId);
    const gate = {
      canHire: can(p.permissions, "hiring", "EDIT"),
      companyLive: true,
      requestsToday: await countRequestsToday(p.id),
      dossierDocs: docs,
      self: false,
      access,
    };
    const state: HiringCompanyRow["state"] =
      access?.status === "GRANTED"
        ? "granted"
        : access?.status === "REQUESTED"
          ? "requested"
          : access?.status === "DENIED" || access?.status === "REVOKED"
            ? "denied"
            : "none";
    // Доступ открыт — строка нужна всегда: по ней рисуется ссылка «открыть
    // досье», даже если просить этому предприятию уже нечего.
    if (state === "granted" || gate.canHire) rows.push({ id: p.id, name: p.name, state });
    if (requestButtonVisible(gate) || state === "granted") visible = true;
    if (gate.canHire && !access?.blocked && state !== "granted") {
      eligible += 1;
      if (requestRefusal(gate) === "daily_limit") limited += 1;
    }
  }

  // Строка «на сегодня запросы исчерпаны» только когда исчерпаны у всех, кем
  // человек вправе просить: иначе кнопка гасла бы при живом втором предприятии.
  return { visible, blocked: eligible > 0 && limited === eligible, companies: rows };
}
