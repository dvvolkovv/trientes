/** Живой прогон слайса IL: временная запись без имени, фото и профиля. Уборка — il-live-clean.ts. */
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";

async function main() {
  const user = await prisma.user.create({
    data: {
      username: "illive_anna",
      email: "illive_anna@example.invalid",
      accounts: { create: { provider: "credentials", providerAccountId: "illive_anna", type: "credentials" } },
    },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({ data: { sessionToken: token, userId: user.id, expires: new Date(Date.now() + 864e5) } });
  console.log(JSON.stringify({ id: user.id, token }));
}
main().finally(() => prisma.$disconnect());
