/** Сеансы и ключи временных записей живого прогона DI — для браузерного прогона. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const company = await prisma.company.findFirst({
    where: { legalName: { startsWith: "dilive" } },
    select: { id: true },
  });
  const users = await prisma.user.findMany({
    where: { username: { startsWith: "dilive" } },
    select: { id: true, username: true, sessions: { select: { sessionToken: true } } },
  });
  const map: Record<string, { id: string; token: string | undefined }> = {};
  for (const u of users) {
    map[(u.username ?? "").replace("dilive_", "")] = { id: u.id, token: u.sessions[0]?.sessionToken };
  }
  console.log(JSON.stringify({ company: company?.id, users: map }));
  await prisma.$disconnect();
}

main();
