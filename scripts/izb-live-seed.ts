/**
 * Живой прогон экрана занятия по варианту B (26.12): студия, опубликованное занятие с
 * ценой и без расписания — его должны открывать в экране занятия, а не в общей форме.
 * Уборка — `scripts/izb-live-clean.ts`.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";

const TAG = "izblive";

async function main() {
  const owner = await prisma.user.create({ data: { username: `${TAG}_owner`, name: "IZB владелец", preferredLocale: "ru" } });
  const co = await prisma.company.create({
    data: {
      ownerUserId: owner.id, displayName: "IZB студия", legalName: "IZB studio GmbH", status: "APPROVED",
      country: "Austria", countryCode: "AT", city: "Вена", activities: ["classes"],
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });
  await prisma.companyPoint.create({
    data: { companyId: co.id, name: "IZB зал", type: "SALES_OFFICE", status: "APPROVED", lat: 48.2104, lon: 16.3767, city: "Вена", countryCode: "AT", address: "Fleischmarkt 16", timezone: "Europe/Vienna" },
  });
  const p = await prisma.product.create({
    data: {
      slug: `${TAG}-hatha`, name: `${TAG} хатха-йога`, kind: "CLASS", category: "health", language: "ru",
      description: "Временное занятие живого прогона: проверка экрана занятия по варианту B.",
      createdByCompanyId: co.id, publishedAt: new Date(), publishedById: owner.id, publishConsentVersion: "wpp-1",
      photos: [{ url: "/uploads/products/dilive-stub.jpg" }],
    },
  });
  await prisma.productOffer.create({ data: { companyId: co.id, productId: p.id, price: 20, currency: "EUR", unit: "place", status: "ACTIVE" } });
  const t = randomBytes(32).toString("hex");
  await prisma.session.create({ data: { sessionToken: t, userId: owner.id, expires: new Date(Date.now() + 86400e3) } });
  console.log(JSON.stringify({ company: co.id, product: p.id, owner: t }));
}
main().finally(() => prisma.$disconnect());
