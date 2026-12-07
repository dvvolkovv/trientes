/**
 * Посев живого прогона слайса EE (согласование блоков паспорта): владелец предприятия,
 * два сотрудника с правом на паспорта (будущие согласующие двух шагов), сотрудник без
 * права и опубликованный паспорт.
 *
 * Уборка — `scripts/ee-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "eelive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "EE владелец", preferredLocale: "ru", role: "USER" },
  });
  const mod1 = await prisma.user.create({
    data: { username: `${TAG}_mod1`, name: "EE товаровед", preferredLocale: "ru", role: "USER" },
  });
  const mod2 = await prisma.user.create({
    data: { username: `${TAG}_mod2`, name: "EE главный", preferredLocale: "ru", role: "USER" },
  });
  const outsider = await prisma.user.create({
    data: { username: `${TAG}_store`, name: "EE кладовщик", preferredLocale: "ru", role: "USER" },
  });

  const role = { products: "EDIT", warehouses: "EDIT" } as const;
  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} brand s.r.o.`,
      displayName: `${TAG} производитель`,
      country: "CZ",
      city: "Praha",
      status: "APPROVED",
      timezone: "Europe/Prague",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });
  const teamRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Товароведы", permissions: role as never },
  });
  const storeRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: "Кладовщики", permissions: { warehouses: "EDIT" } as never },
  });
  for (const u of [mod1, mod2]) {
    await prisma.companyMember.create({
      data: { companyId: company.id, userId: u.id, role: "VIEWER", roleId: teamRole.id },
    });
  }
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: outsider.id, role: "VIEWER", roleId: storeRole.id },
  });

  const product = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      name: `${TAG} чай зелёный`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      brand: "EE Brand",
      description:
        "Зелёный чай крупнолистовой, собран вручную. Этот текст набран ради живого прогона согласования блоков паспорта и будет убран вместе с записью.",
      ingredients: "лист зелёного чая",
      // Адрес кадра — наш корень с каталогом предприятия: иначе правка паспорта
      // отвергается `bad_media_url` (правило BB о чужих адресах).
      photos: [{ url: `/uploads/products/${company.id}/eelivetea.jpg` }] as never,
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
  });

  console.log(
    JSON.stringify(
      {
        companyId: company.id,
        productId: product.id,
        slug: product.slug,
        owner: { id: owner.id, username: owner.username, token: await session(owner.id) },
        mod1: { id: mod1.id, username: mod1.username, token: await session(mod1.id) },
        mod2: { id: mod2.id, username: mod2.username, token: await session(mod2.id) },
        outsider: { id: outsider.id, username: outsider.username, token: await session(outsider.id) },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
