/**
 * Уборка живого прогона слайса HN. Снимает временные записи, предприятие, дела споров и
 * файлы фото заявок — живых данных прода не трогает.
 */
import { prisma } from "../src/lib/prisma";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { returnMediaRoot } from "../src/lib/returns/files";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: "hnlive_" } },
    select: { id: true, username: true },
  });
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: "HN live" } },
    select: { id: true },
  });

  // Дела споров: у дела связь с заявкой односторонняя, поэтому снимаем по её номеру до
  // того, как каскад снесёт сами заявки.
  const requests = await prisma.returnRequest.findMany({
    where: { companyId: { in: companies.map((c) => c.id) } },
    select: { id: true, saleId: true },
  });
  if (requests.length > 0) {
    await prisma.complianceCase.deleteMany({
      where: { subjectType: "RETURN_DISPUTE", subjectId: { in: requests.map((r) => r.id) } },
    });
  }
  for (const r of requests) await rm(join(returnMediaRoot(), r.saleId), { recursive: true, force: true });

  for (const c of companies) await prisma.company.delete({ where: { id: c.id } });
  for (const u of users) await prisma.user.delete({ where: { id: u.id } });

  const products = await prisma.product.findMany({
    where: { name: { startsWith: "HN live" } },
    select: { id: true },
  });
  for (const p of products) await prisma.product.delete({ where: { id: p.id } });

  console.log(
    `убрано: записей ${users.length}, предприятий ${companies.length}, заявок ${requests.length}, паспортов ${products.length}`,
  );
}

main().finally(() => prisma.$disconnect());
