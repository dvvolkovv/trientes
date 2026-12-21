/**
 * Уборка живого прогона слайса HS. Снимает всё, что завёл `hs-live-seed.ts`, вместе с
 * файлами фото заданий: прогон не оставляет следа в проде.
 */
import { rm } from "node:fs/promises";
import { prisma } from "../src/lib/prisma";
import { homeworkRoot } from "../src/lib/classes/homework-root";
import { join } from "node:path";

const TAG = "hslive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: `${TAG}-` } },
    select: { id: true },
  });

  // Каталоги фото заданий — по самим заданиям этих предприятий.
  const homework = await prisma.classHomework.findMany({
    where: { companyId: { in: companies.map((c) => c.id) } },
    select: { id: true },
  });
  for (const h of homework) await rm(join(homeworkRoot(), h.id), { recursive: true, force: true }).catch(() => undefined);

  await prisma.classHomework.deleteMany({ where: { companyId: { in: companies.map((c) => c.id) } } });
  await prisma.specialistMessage.deleteMany({ where: { thread: { OR: [{ specialistUserId: { in: ids } }, { customerUserId: { in: ids } }] } } });
  await prisma.specialistThread.deleteMany({ where: { OR: [{ specialistUserId: { in: ids } }, { customerUserId: { in: ids } }] } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: `${TAG}-` } } });
  await prisma.company.deleteMany({ where: { id: { in: companies.map((c) => c.id) } } });
  await prisma.userNotification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ users: ids.length, companies: companies.length, homework: homework.length }));
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
