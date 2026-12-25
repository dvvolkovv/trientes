/** Посев живого прогона слайса IU (подарочные сертификаты). Уборка — `iu-live-clean.ts`. */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

async function main() {
  const mkUser = async (username: string) => {
    const u = await prisma.user.create({ data: { username, name: username, preferredLocale: "ru" } });
    const token = randomBytes(24).toString("hex");
    await prisma.session.create({ data: { sessionToken: token, userId: u.id, expires: new Date(Date.now() + 7 * 864e5) } });
    return { u, token };
  };
  const owner = await mkUser("iulive_owner");
  const buyer = await mkUser("iulive_buyer");
  const shop = await prisma.company.create({
    data: {
      ownerUserId: owner.u.id, legalName: "IU Shop s.r.o.", displayName: "iulive лавка",
      status: "APPROVED", countryCode: "AT", city: "Wien", activities: ["services"],
      members: { create: [{ userId: owner.u.id, role: "OWNER" }] },
    },
  });
  const p = await prisma.product.create({
    data: {
      slug: `iulive-${randomBytes(4).toString("hex")}`, name: "iulive стрижка", kind: "SERVICE", category: "services",
      language: "ru", createdByCompanyId: shop.id, description: "Пробная услуга", photos: [{ url: "/uploads/products/x.png" }],
      publishedAt: new Date(), publishConsentVersion: "wpp-1",
    },
  });
  await prisma.productOffer.create({ data: { companyId: shop.id, productId: p.id, price: "30", currency: "EUR", unit: "service", status: "ACTIVE" } });
  console.log(JSON.stringify({ owner: owner.token, buyer: buyer.token, company: shop.id }));
}
main().finally(() => prisma.$disconnect());
