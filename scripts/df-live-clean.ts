/**
 * Уборка живого прогона DF: доступы, бумаги и предприятие уходят каскадом.
 *
 * Файлы каскад не уносит — они лежат в приватном корне, и забытый каталог
 * остался бы сиротой (ту же цену уже платила уборка AU). Поэтому адреса
 * собираются **до** удаления строк.
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const ROOT = process.env.SPECIALIST_DOSSIER_ROOT ?? join(process.cwd(), ".private-uploads", "dossier");

async function main() {
  const people = await prisma.user.findMany({
    where: { username: { startsWith: "dflive_" } },
    select: { id: true },
  });
  const companies = await prisma.company.deleteMany({ where: { legalName: "DF live s.r.o." } });
  const users = await prisma.user.deleteMany({ where: { username: { startsWith: "dflive_" } } });
  for (const p of people) await rm(join(ROOT, p.id), { recursive: true, force: true });
  console.log(JSON.stringify({ companies: companies.count, users: users.count, roots: people.length }));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
