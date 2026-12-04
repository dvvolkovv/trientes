/**
 * Посев живого прогона слайса DK (мастер создания позиции в один поток).
 * Снимает `dk-live-clean.ts`.
 *
 *   npx tsx scripts/dk-live-seed.ts
 *
 * Своё предприятие — живых мерчантов прогон не трогает. Нужны разом: залистованное
 * предприятие с точкой и полкой (шаг «Наличие» кладёт первый приход), свой черновик
 * (возврат в мастер по `?draft=`) и **чужой опубликованный паспорт**, чтобы пройти путь
 * «Продаю это», и сотрудник без права на цену — у него шага цены быть не должно.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "dklive";
const PASSWORD = "dk-live-pass-7731";

async function user(suffix: string, name: string) {
  const hash = await hashPassword(PASSWORD);
  const row = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      role: "USER",
      passwordHash: hash,
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({ data: { sessionToken: token, userId: row.id, expires: new Date(Date.now() + 864e5) } });
  return { id: row.id, token };
}

async function main() {
  const owner = await user("owner", "DK live owner");
  const keeper = await user("keeper", "DK live keeper");
  const rival = await user("rival", "DK live rival");

  const mine = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} s.r.o.`,
      displayName: `${TAG} studio`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона DK.",
      category: "shop",
      timezone: "Europe/Prague",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: mine.id,
      name: `${TAG} полка в центре`,
      type: "SHOP",
      status: "APPROVED",
      countryCode: "CZ",
      city: "Prague",
      address: "Dlouhá 14",
      lat: 50.0885,
      lon: 14.4235,
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });

  const shelf = await prisma.warehouse.create({
    data: { companyId: mine.id, kind: "SHELF", name: `${TAG} полка`, pointId: point.id },
    select: { id: true },
  });
  const wholesale = await prisma.warehouse.create({
    data: { companyId: mine.id, kind: "WHOLESALE", name: `${TAG} склад`, countryCode: "CZ" },
    select: { id: true },
  });

  // Кладовщик: своя роль без права на цену — у него шага «Моё предложение» быть не должно.
  const role = await prisma.companyTeamRole.create({
    data: {
      companyId: mine.id,
      name: `${TAG} кладовщик`,
      permissions: { products: "EDIT", warehouses: "EDIT" },
    },
    select: { id: true },
  });
  await prisma.companyMember.create({ data: { companyId: mine.id, userId: keeper.id, role: "VIEWER", roleId: role.id } });

  const theirs = await prisma.company.create({
    data: {
      ownerUserId: rival.id,
      legalName: `${TAG} rival s.r.o.`,
      displayName: `${TAG} rival`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Brno",
      address: "Masarykova 2, 60200 Brno, Czechia",
      description: "Второе временное предприятие живого прогона DK.",
      category: "shop",
      timezone: "Europe/Prague",
      members: { create: [{ userId: rival.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  // Чужой опубликованный паспорт: к нему мастер подключает своё предложение.
  const foreign = await prisma.product.create({
    data: {
      slug: `${TAG}-coffee`,
      kind: "GOODS",
      name: `${TAG} кофе молотый`,
      brand: `${TAG} roasters`,
      category: "drinks",
      language: "ru",
      description:
        "Молотый кофе средней обжарки из зерна одного хозяйства: вкус с ореховой нотой, " +
        "рекомендуемая заварка — двенадцать граммов на двести миллилитров воды.",
      photos: [{ url: `/uploads/products/${TAG}/seed1.png` }],
      createdByCompanyId: theirs.id,
      ownerCompanyId: theirs.id,
      publishedAt: new Date(),
      publishedById: rival.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });

  // Свой черновик: возврат в мастер по `?draft=`.
  const draft = await prisma.product.create({
    data: {
      slug: `${TAG}-mug`,
      kind: "GOODS",
      name: `${TAG} кружка`,
      category: "home",
      language: "ru",
      description: "Кружка.",
      photos: [{ url: `/uploads/products/${TAG}/seed2.png` }],
      createdByCompanyId: mine.id,
    },
    select: { id: true, slug: true },
  });

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        owner: { id: owner.id, token: owner.token },
        keeper: { id: keeper.id, token: keeper.token },
        rival: { id: rival.id, token: rival.token },
        mine: mine.id,
        theirs: theirs.id,
        point: point.id,
        shelf: shelf.id,
        wholesale: wholesale.id,
        foreign,
        draft,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
