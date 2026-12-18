/** Посев живого прогона слайса GS. Убирает scripts/gs-live-clean.ts. */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function session(userId: string) {
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 7 * 864e5) },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: "gslive_owner", name: "GS Владелец", preferredLocale: "ru" },
  });
  const worker = await prisma.user.create({
    data: { username: "gslive_worker", name: "GS Сотрудник", preferredLocale: "ru" },
  });

  const studio = await prisma.company.create({
    data: {
      ownerUserId: owner.id, legalName: "GS Studio s.r.o.", displayName: "gslive студия",
      status: "APPROVED", countryCode: "CZ", city: "Praha", activities: ["classes"],
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
      teamRoles: {
        create: [{ name: "GS роль", permissions: { card: "EDIT", products: "EDIT", classes: "EDIT", warehouses: "EDIT", supply: "EDIT" } }],
      },
    },
  });

  const shop = await prisma.company.create({
    data: {
      ownerUserId: owner.id, legalName: "GS Shop s.r.o.", displayName: "gslive лавка",
      status: "APPROVED", countryCode: "CZ", city: "Praha", activities: ["goods"],
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
  });

  const blank = await prisma.company.create({
    data: {
      ownerUserId: owner.id, legalName: "GS Blank s.r.o.", displayName: "gslive без видов",
      status: "APPROVED", countryCode: "CZ", city: "Praha",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
  });

  // Сотрудник с правами, но не владелец: экран модулей ему 404.
  const role = await prisma.companyTeamRole.findFirst({ where: { companyId: studio.id } });
  await prisma.companyMember.create({
    data: { companyId: studio.id, userId: worker.id, role: "EDITOR", roleId: role?.id ?? null },
  });

  console.log(JSON.stringify({
    ownerSession: await session(owner.id),
    workerSession: await session(worker.id),
    studio: studio.id, shop: shop.id, blank: blank.id,
  }, null, 2));
  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
