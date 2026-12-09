/**
 * Посев живого прогона слайса FF (рабочее пространство паспорта; ТЗ WPP 6.1).
 *
 * Что заводится:
 *  - **стюард** (`fflive_owner`) с залистованным предприятием и двумя опубликованными
 *    паспортами: неполный (на нём видна полнота по блокам) и полный;
 *  - **товаровед стюарда** (`fflive_staff`) с ролью, где `products: VIEW` и `tasks: EDIT`:
 *    на нём видно, что заметку пишет и наблюдатель, а заготовку задачи ставит носитель
 *    права `tasks`;
 *  - **кладовщик** (`fflive_keeper`) без права `products` — ему рабочее пространство 404;
 *  - **агентство-участник** (`fflive_agency`) с живым участием по блокам «Описание» и
 *    «Медиа»: оно пишет заметки и видит страницу;
 *  - **сосед** (`fflive_rival`) с предложением к тому же паспорту и **без** участия: ему
 *    404 — рабочее пространство не открывается тому, кто лишь поставил цену.
 *
 * Уборка — `scripts/ff-live-clean.ts`.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";

const TAG = "fflive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5), createdAt: new Date() },
  });
  return token;
}

async function company(input: { ownerId: string; suffix: string; display: string }) {
  return prisma.company.create({
    data: {
      ownerUserId: input.ownerId,
      legalName: `${TAG} ${input.suffix} GmbH`,
      displayName: input.display,
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      timezone: "Europe/Vienna",
      members: { create: { userId: input.ownerId, role: "OWNER" } },
    },
    select: { id: true, displayName: true },
  });
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "FF стюард", preferredLocale: "ru", role: "USER" },
  });
  const staff = await prisma.user.create({
    data: { username: `${TAG}_staff`, name: "FF товаровед", preferredLocale: "ru", role: "USER" },
  });
  const keeper = await prisma.user.create({
    data: { username: `${TAG}_keeper`, name: "FF кладовщик", preferredLocale: "ru", role: "USER" },
  });
  const agency = await prisma.user.create({
    data: { username: `${TAG}_agency`, name: "FF агентство", preferredLocale: "ru", role: "USER" },
  });
  const rival = await prisma.user.create({
    data: { username: `${TAG}_rival`, name: "FF сосед", preferredLocale: "ru", role: "USER" },
  });

  const ownerCo = await company({ ownerId: owner.id, suffix: "shop", display: `${TAG} лавка` });
  const agencyCo = await company({ ownerId: agency.id, suffix: "agency", display: `${TAG} агентство` });
  const rivalCo = await company({ ownerId: rival.id, suffix: "rival", display: `${TAG} сосед` });

  // Товаровед: видит паспорта, ставит задачи — но править паспорт не вправе.
  const viewRole = await prisma.companyTeamRole.create({
    data: {
      companyId: ownerCo.id,
      name: "FF товаровед",
      permissions: { products: "VIEW", tasks: "EDIT" } as never,
    },
  });
  await prisma.companyMember.create({
    data: { companyId: ownerCo.id, userId: staff.id, role: "EDITOR", roleId: viewRole.id },
  });
  // Кладовщик: ни одного права на паспорта.
  const keeperRole = await prisma.companyTeamRole.create({
    data: { companyId: ownerCo.id, name: "FF кладовщик", permissions: { warehouses: "EDIT" } as never },
  });
  await prisma.companyMember.create({
    data: { companyId: ownerCo.id, userId: keeper.id, role: "EDITOR", roleId: keeperRole.id },
  });

  // Неполный паспорт: нет описания, документа, правил использования и характеристик —
  // на нём видна раскладка недостающего по блокам.
  const thin = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      name: `${TAG} чай`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description: "",
      manufacturerName: null,
      photos: [{ url: `/uploads/products/${ownerCo.id}/${TAG}-tea.jpg` }] as never,
      createdByCompanyId: ownerCo.id,
      ownerCompanyId: ownerCo.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true, name: true },
  });

  // Полный паспорт: взят L3, блоки готовы — на нём видно «Готово» у всех шести блоков.
  const full = await prisma.product.create({
    data: {
      slug: `${TAG}-jam`,
      name: `${TAG} варенье`,
      brand: `${TAG} Brand`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description:
        "Паспорт набран ради живого прогона рабочего пространства: он взял третий уровень, и все шесть блоков правки заполнены.",
      usage: "Хранить в сухом месте, после открытия — в холодильнике.",
      manufacturerName: `${TAG} Manufaktur`,
      originCountry: "AT",
      attributes: [
        { key: "model", value: "J-1" },
        { key: "weight", value: "330", unit: "g" },
        { key: "netWeight", value: "320", unit: "g" },
        { key: "shelfLife", value: "365", unit: "day" },
        { key: "storage", value: "в сухом месте" },
        { key: "allergens", value: "нет" },
      ] as never,
      photos: [{ url: `/uploads/products/${ownerCo.id}/${TAG}-jam.jpg` }] as never,
      documents: [{ url: `/uploads/products/${ownerCo.id}/${TAG}-decl.pdf`, label: "Декларация" }] as never,
      createdByCompanyId: ownerCo.id,
      ownerCompanyId: ownerCo.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true, name: true },
  });

  // Агентство — живой участник паспорта по двум блокам (ED).
  await prisma.productMember.create({
    data: {
      productId: thin.id,
      companyId: agencyCo.id,
      blocks: ["description", "media"],
      invitedById: owner.id,
    },
  });

  // Сосед: только предложение, участия нет.
  await prisma.productOffer.create({
    data: {
      companyId: rivalCo.id,
      productId: thin.id,
      price: "4.9",
      currency: "EUR",
      unit: "pcs",
      stockVisibility: "BANDS",
      priceMode: "FIXED",
    },
  });

  const tokens = {
    owner: await session(owner.id),
    staff: await session(staff.id),
    keeper: await session(keeper.id),
    agency: await session(agency.id),
    rival: await session(rival.id),
  };

  console.log(
    JSON.stringify(
      {
        companies: { owner: ownerCo.id, agency: agencyCo.id, rival: rivalCo.id },
        products: { thinId: thin.id, thinSlug: thin.slug, fullId: full.id, fullSlug: full.slug },
        tokens,
      },
      null,
      2,
    ),
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
