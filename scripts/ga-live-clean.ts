/**
 * Уборка живого прогона починки GA. Снимает всё, что завёл `ga-live-seed.ts`, и
 * стирает каталоги вложений ниток: оставленные файлы — тот же мусор, что забытый
 * `next start` на порту 3200 (CE, CM, DK).
 */
import { rm } from "node:fs/promises";
import { prisma } from "../src/lib/prisma";
import { proChatRoot } from "../src/lib/specialists/chat-media-root";
import { join } from "node:path";

const TAG = "galive";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true, username: true },
  });
  const ids = users.map((u) => u.id);
  const threads = await prisma.specialistThread.findMany({
    where: { OR: [{ specialistUserId: { in: ids } }, { customerUserId: { in: ids } }] },
    select: { id: true },
  });
  for (const t of threads) {
    await rm(join(proChatRoot(), t.id), { recursive: true, force: true });
  }
  await prisma.specialistThread.deleteMany({ where: { id: { in: threads.map((t) => t.id) } } });
  await prisma.specialistProfile.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  console.log(JSON.stringify({ users: users.map((u) => u.username), threads: threads.length }, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
