/**
 * Живой прогон слайса JF (время приёма услуги и аренды). Убирается `je-live-clean.ts`.
 * Своя студия с залом и живой (пробной) ссылкой оплаты — живых мерчантов не трогаем.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";

const TAG = "jflive";

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "JF владелец", firstName: "Ирина", lastName: "Ветрова", role: "USER", preferredLocale: "ru" },
  });
  const buyer = await prisma.user.create({
    data: { username: `${TAG}_buyer`, name: "JF покупатель", role: "USER", preferredLocale: "ru" },
  });
  const co = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      displayName: "JF массажный салон",
      legalName: "JF salon GmbH",
      status: "APPROVED",
      country: "Austria",
      countryCode: "AT",
      city: "Вена",
      address: "Fleischmarkt 16, 1010 Wien",
      activities: ["services"],
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });
  await prisma.companyPoint.create({
    data: {
      companyId: co.id,
      name: "JF салон",
      type: "SALES_OFFICE",
      status: "APPROVED",
      lat: 48.2104257,
      lon: 16.3767041,
      city: "Вена",
      countryCode: "AT",
      address: "Fleischmarkt 16",
      timezone: "Europe/Vienna",
    },
  });
  await prisma.companyPayLink.create({
    data: { companyId: co.id, linkId: "pl_JFliveTest01", merchantId: "m_jflive", merchantName: "JF live", unit: "EUR", checkedAt: new Date() },
  });
  const now = new Date();
  const mk = async (slug: string, name: string, kind: "SERVICE" | "BOOKING", unit: string, price: number) => {
    const p = await prisma.product.create({
      data: {
        slug: `${TAG}-${slug}`,
        name,
        kind,
        category: "services",
        language: "ru",
        description: "Временный паспорт живого прогона слайса JF: создан скриптом и удаляется парным скриптом уборки.",
        photos: [],
        createdByCompanyId: co.id,
        publishedAt: now,
        publishConsentVersion: "wpp-1",
      },
    });
    await prisma.productOffer.create({
      data: { companyId: co.id, productId: p.id, price, currency: "EUR", unit, sellChannels: ["OFFLINE"] },
    });
    return p.id;
  };
  const service = await mk("massage", "JF массаж спины", "SERVICE", "service", 40);
  const rent = await mk("hall", "JF аренда зала", "BOOKING", "hour", 25);
  const tok = async (userId: string) => {
    const t = randomBytes(32).toString("hex");
    await prisma.session.create({ data: { sessionToken: t, userId, expires: new Date(Date.now() + 86400e3) } });
    return t;
  };
  console.log(JSON.stringify({ service, rent, company: co.id, owner: await tok(owner.id), buyer: await tok(buyer.id) }));
}

main().finally(() => prisma.$disconnect());
