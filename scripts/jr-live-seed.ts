/** Посев живого прогона слайса JR (товарная ветка дерева рубрик). */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function main() {
  const owner = await prisma.user.create({ data: { username: "jrlive_owner", name: "JR Владелец", preferredLocale: "ru" } });
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({ data: { sessionToken: token, userId: owner.id, expires: new Date(Date.now() + 7 * 864e5) } });
  const shop = await prisma.company.create({
    data: {
      ownerUserId: owner.id, legalName: "JR Shop s.r.o.", displayName: "jrlive лавка",
      status: "APPROVED", countryCode: "AT", city: "Wien", activities: ["goods"],
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
  });
  // Товар без рубрики в группе «еда» — каталог обязан положить его в раздел «Продукты питания».
  const legacy = await prisma.product.create({
    data: {
      slug: `jrlive-${randomBytes(4).toString("hex")}`, name: "jrlive мёд без рубрики", kind: "GOODS", category: "food", language: "ru",
      createdByCompanyId: shop.id, description: "Пробный товар", photos: [{ url: "/uploads/products/x.png" }],
      publishedAt: new Date(), publishConsentVersion: "wpp-1",
    },
  });
  console.log(JSON.stringify({ token, companyId: shop.id, legacy: legacy.slug }));
}

main().finally(() => prisma.$disconnect());
