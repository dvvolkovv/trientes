/** Посев живого прогона слайса IO (хаб клиента). Убирает scripts/io-live-clean.ts. */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function main() {
  const user = await prisma.user.create({
    data: { username: "iolive_anna", name: "IO Анна", firstName: "Анна", preferredLocale: "ru" },
  });
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: user.id, expires: new Date(Date.now() + 864e5) },
  });
  console.log(JSON.stringify({ user: user.id, token }));
}

main().finally(() => prisma.$disconnect());
