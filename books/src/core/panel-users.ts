import type { PanelRole, PanelUser, Prisma, PrismaClient } from "@prisma/client";
import { audit, type Actor } from "../audit.js";

// Люди панели (слайс KQ). Учётных записей у панели нет: человека опознаёт источник и
// называет его права. Организация вправе только СУЗИТЬ их — ограничить до просмотра или
// закрыть доступ; поднять права панель не может, иначе выдать права себе можно было бы
// мимо источника (правило `self_grant`). Управляет доступом тот, кого источник назвал
// управляющим (у Trientes — владелец предприятия), и никогда — самим собой или другим
// управляющим: закрыть доступ владельцу значило бы спорить с источником о том, кто он.

type Db = PrismaClient | Prisma.TransactionClient;

/** Права сеанса: названное источником, суженное решением организации. */
export function effectiveRole(platform: PanelRole, cap: PanelRole | null): PanelRole {
  return cap === "VIEW" ? "VIEW" : platform;
}

export type ManageDenial = "not_manager" | "self" | "target_manager";

/** Вправе ли `actor` менять доступ `target`. Чистая: её читают экран и действие. */
export function manageDenial(actor: { userRef: string; manager: boolean }, target: { userRef: string; manager: boolean }): ManageDenial | null {
  if (!actor.manager) return "not_manager";
  if (actor.userRef === target.userRef) return "self";
  if (target.manager) return "target_manager";
  return null;
}

/** Место в тарифе занимает вошедший и не закрытый: закрытый место освобождает. */
export function seatsTaken(db: Db, tenantId: string) {
  return db.panelUser.count({ where: { tenantId, blockedAt: null } });
}

export type SeatVerdict = "ok" | "blocked" | "users_limit";

/** Можно ли впустить человека: прежний незакрытый — всегда, новый — пока есть место. */
export async function seatVerdict(db: Db, tenantId: string, userRef: string, maxUsers: number | null): Promise<SeatVerdict> {
  const u = await db.panelUser.findUnique({ where: { tenantId_userRef: { tenantId, userRef } }, select: { blockedAt: true } });
  if (u?.blockedAt) return "blocked";
  if (u || !maxUsers) return "ok";
  return (await seatsTaken(db, tenantId)) >= maxUsers ? "users_limit" : "ok";
}

/** Вход по ссылке: человек записывается, права источника освежаются, сеанс получает суженное. */
export async function recordEntry(
  tx: Prisma.TransactionClient,
  link: { tenantId: string; userRef: string; userName: string; role: PanelRole; manager: boolean; advisor: boolean },
): Promise<PanelUser> {
  const now = new Date();
  return tx.panelUser.upsert({
    where: { tenantId_userRef: { tenantId: link.tenantId, userRef: link.userRef } },
    create: { tenantId: link.tenantId, userRef: link.userRef, userName: link.userName, platformRole: link.role, manager: link.manager, advisor: link.advisor, firstSeenAt: now, lastSeenAt: now },
    update: { userName: link.userName, platformRole: link.role, manager: link.manager, advisor: link.advisor, lastSeenAt: now },
  });
}

export type UserAction = "limit" | "unlimit" | "block" | "unblock" | "end_sessions";
export type UserActionResult = { ok: true; ended: number } | { ok: false; code: string };

const ACTION_CODE: Record<UserAction, string> = {
  limit: "PANEL_USER_LIMITED",
  unlimit: "PANEL_USER_UNLIMITED",
  block: "PANEL_USER_BLOCKED",
  unblock: "PANEL_USER_UNBLOCKED",
  end_sessions: "PANEL_USER_SESSIONS_ENDED",
};

/**
 * Одна дверь на все решения о доступе. Сужение и закрытие гасят живые сеансы человека —
 * иначе решение вступило бы в силу через восемь часов; снятие ограничения сеансов не
 * трогает: новые права придут при следующем входе, а выкидывать человека ради того, чтобы
 * дать ему больше, незачем.
 */
export async function applyUserAction(
  db: PrismaClient,
  tenantId: string,
  actor: { userRef: string; userName: string; manager: boolean },
  userId: string,
  action: UserAction,
  opts: { reason?: string; maxUsers?: number | null } = {},
): Promise<UserActionResult> {
  const reason = (opts.reason ?? "").trim();
  if (action === "block" && reason.length < 3) return { ok: false, code: "reason_required" };
  if (reason.length > 300) return { ok: false, code: "reason_too_long" };
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} FOR UPDATE`;
    const u = await tx.panelUser.findFirst({ where: { id: userId, tenantId } });
    if (!u) return { ok: false, code: "not_found" } as const;
    const denial = manageDenial(actor, u);
    if (denial) return { ok: false, code: denial } as const;
    const now = new Date();
    switch (action) {
      case "limit":
        if (u.platformRole === "VIEW" || u.roleCap === "VIEW") return { ok: false, code: "already_view" } as const;
        await tx.panelUser.update({ where: { id: u.id }, data: { roleCap: "VIEW" } });
        break;
      case "unlimit":
        if (!u.roleCap) return { ok: false, code: "not_limited" } as const;
        await tx.panelUser.update({ where: { id: u.id }, data: { roleCap: null } });
        break;
      case "block":
        if (u.blockedAt) return { ok: false, code: "already_blocked" } as const;
        await tx.panelUser.update({ where: { id: u.id }, data: { blockedAt: now, blockedBy: actor.userName, blockReason: reason } });
        break;
      case "unblock":
        if (!u.blockedAt) return { ok: false, code: "not_blocked" } as const;
        if (opts.maxUsers && (await tx.panelUser.count({ where: { tenantId, blockedAt: null } })) >= opts.maxUsers) {
          return { ok: false, code: "users_limit" } as const;
        }
        await tx.panelUser.update({ where: { id: u.id }, data: { blockedAt: null, blockedBy: null, blockReason: null } });
        break;
      case "end_sessions":
        break;
    }
    const ended = action === "unlimit" || action === "unblock" ? { count: 0 }
      : await tx.panelSession.updateMany({ where: { tenantId, userRef: u.userRef, endedAt: null, expiresAt: { gt: now } }, data: { endedAt: now } });
    const who: Actor = { kind: "PANEL_USER", id: actor.userRef };
    await audit(tx, who, ACTION_CODE[action], tenantId, { name: actor.userName, target: u.userName, ...(reason ? { reason } : {}), ended: ended.count });
    return { ok: true, ended: ended.count } as const;
  });
}
