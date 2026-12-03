/**
 * Уборка живого прогона DE: заказы, нитки и предприятие уходят каскадом.
 *
 * Снимки каскад не уносит — они лежат файлами в приватном корне, и забытый
 * каталог остался бы сиротой (ту же цену уже платила уборка AU за осиротевшие
 * файлы). Поэтому адреса собираются **до** удаления строк.
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const ROOT = process.env.ORDER_MEDIA_ROOT ?? join(process.cwd(), ".private-uploads", "orders");

async function main() {
  const orders = await prisma.serviceOrder.findMany({
    where: { specialist: { username: { startsWith: "delive_" } } },
    select: { id: true },
  });
  const companies = await prisma.company.deleteMany({ where: { legalName: "DE live s.r.o." } });
  const users = await prisma.user.deleteMany({ where: { username: { startsWith: "delive_" } } });
  for (const o of orders) await rm(join(ROOT, o.id), { recursive: true, force: true });
  console.log(JSON.stringify({ companies: companies.count, users: users.count, media: orders.length }));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
