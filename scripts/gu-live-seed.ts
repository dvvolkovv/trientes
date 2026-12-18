/** Посев живого прогона слайса GU (знаки плиток). Убирает scripts/gu-live-clean.ts. */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function main() {
  const owner = await prisma.user.create({
    data: { username: "gulive_owner", name: "GU Владелец", preferredLocale: "ru" },
  });
  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: "GU Shop s.r.o.",
      displayName: "gulive лавка",
      status: "APPROVED",
      countryCode: "CZ",
      city: "Praha",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
  });
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: owner.id, expires: new Date(Date.now() + 864e5) },
  });
  console.log(JSON.stringify({ owner: owner.id, company: company.id, token }, null, 2));
}

main().finally(() => prisma.$disconnect());
