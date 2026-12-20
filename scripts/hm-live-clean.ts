/**
 * Уборка живого прогона слайса HM. Снимает временные записи, предприятие и файлы
 * фотографий расходов — живых данных прода не трогает.
 */
import { prisma } from "../src/lib/prisma";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { selfEmployedRoot } from "../src/lib/self-employed/files";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: "hmlive_" } },
    select: { id: true, username: true, selfEmployed: { select: { id: true } } },
  });

  for (const u of users) {
    if (u.selfEmployed) {
      await rm(join(selfEmployedRoot(), u.selfEmployed.id), { recursive: true, force: true });
    }
  }

  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: "HM live" } },
    select: { id: true },
  });
  for (const c of companies) await prisma.company.delete({ where: { id: c.id } });

  for (const u of users) await prisma.user.delete({ where: { id: u.id } });

  console.log(`убрано: записей ${users.length}, предприятий ${companies.length}`);
}

main().finally(() => prisma.$disconnect());
