/** Посев живого прогона слайса LF (вход по ключу): одна запись с сеансом. */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";

async function main() {
  const u = await prisma.user.create({
    data: { username: "lflive_anna", name: "LF live", email: "lflive-anna@example.test", preferredLocale: "ru", emailVerified: new Date() },
  });
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: u.id, expires: new Date(Date.now() + 86400e3), createdAt: new Date() },
  });
  console.log(JSON.stringify({ id: u.id, token }));
  await prisma.$disconnect();
}
main();
