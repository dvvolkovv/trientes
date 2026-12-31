import type { PrismaClient, ActorKind, Prisma } from "@prisma/client";
export type Actor = { kind: ActorKind; id: string | null };

export function audit(
  db: PrismaClient | Prisma.TransactionClient,
  actor: Actor,
  action: string,
  tenantId: string | null,
  meta?: Prisma.InputJsonValue,
) {
  return db.auditEvent.create({
    data: { actorKind: actor.kind, actorId: actor.id, action, tenantId, meta },
  });
}
