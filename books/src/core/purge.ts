import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * Снос организации целиком. Строки проводок держат счета, денежные счета и аналитики
 * ссылкой NO ACTION — счёт с проводками удалить нельзя ничем, — поэтому каскад от
 * организации обязан идти в этом порядке, а не одним DELETE.
 */
export async function purgeTenants(db: PrismaClient | Prisma.TransactionClient, where: Prisma.TenantWhereInput) {
  const ids = (await db.tenant.findMany({ where, select: { id: true } })).map((t) => t.id);
  if (!ids.length) return 0;
  await db.fixedAsset.deleteMany({ where: { tenantId: { in: ids } } });
  await db.stockDoc.deleteMany({ where: { tenantId: { in: ids } } });
  await db.payrollRun.deleteMany({ where: { tenantId: { in: ids } } });
  await db.employee.deleteMany({ where: { tenantId: { in: ids } } });
  await db.line.deleteMany({ where: { tenantId: { in: ids } } });
  await db.entry.deleteMany({ where: { tenantId: { in: ids }, reversesId: { not: null } } });
  await db.entry.deleteMany({ where: { tenantId: { in: ids } } });
  await db.invoice.deleteMany({ where: { tenantId: { in: ids }, isCredit: true } });
  await db.invoice.deleteMany({ where: { tenantId: { in: ids } } });
  await db.cashShift.deleteMany({ where: { tenantId: { in: ids } } });
  await db.bankStatement.deleteMany({ where: { tenantId: { in: ids } } });
  await db.moneyAccount.deleteMany({ where: { tenantId: { in: ids } } });
  await db.tenant.deleteMany({ where: { id: { in: ids } } });
  return ids.length;
}
