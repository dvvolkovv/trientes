/**
 * Посев живого прогона слайса ID (сопряжение кошелька по QR).
 *
 * Заводит двоих: владельца с предприятием (вторая дорога) и постороннего — чтобы
 * проверить, что чужой код не принимается. Настоящей ссылки оплаты посев не придумывает:
 * номер `pl_…` выдаёт служба, и подставлять свой значило бы проверять выдумку (решение IA).
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";

const TAG = "idlive";

async function user(name: string, locale = "ru") {
  const u = await prisma.user.create({
    data: {
      username: `${TAG}_${name}`,
      name: `ID live ${name}`,
      email: `${TAG}-${name}@example.test`,
      role: "USER",
      preferredLocale: locale,
      notifyEmail: true,
      emailVerified: new Date(),
    },
  });
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: {
      sessionToken: token,
      userId: u.id,
      expires: new Date(Date.now() + 7 * 24 * 3600 * 1000),
      createdAt: new Date(),
    },
  });
  return { id: u.id, username: u.username, token };
}

async function main() {
  const owner = await user("owner");
  const stranger = await user("stranger");

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} GmbH`,
      displayName: `${TAG} студия`,
      country: "AT",
      city: "Wien",
      status: "APPROVED",
      kybStatus: "APPROVED",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
    select: { id: true, displayName: true },
  });

  console.log(JSON.stringify({ owner, stranger, company }, null, 1));
  await prisma.$disconnect();
}

main();
