/**
 * Живой прогон слайса IY (новое занятие раздел за разделом). Убирается `iy-live-clean.ts`.
 * Своя студия с залом и живой (пробной) ссылкой оплаты — живых мерчантов не трогаем.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";

const TAG = "iylive";

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "IY владелец", firstName: "Ирина", lastName: "Ветрова", role: "USER", preferredLocale: "ru" },
  });
  const buyer = await prisma.user.create({
    data: { username: `${TAG}_buyer`, name: "IY ученица", role: "USER", preferredLocale: "ru" },
  });
  const co = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      displayName: "IY студия йоги",
      legalName: "IY studio GmbH",
      status: "APPROVED",
      country: "Austria",
      countryCode: "AT",
      city: "Вена",
      address: "Fleischmarkt 16, 1010 Wien",
      activities: ["classes"],
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });
  await prisma.companyPoint.create({
    data: {
      companyId: co.id,
      name: "IY зал на Флайшмаркт",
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
    data: { companyId: co.id, linkId: "pl_IYliveTest01", merchantId: "m_iylive", merchantName: "IY live", unit: "EUR", checkedAt: new Date() },
  });
  const tok = async (userId: string) => {
    const t = randomBytes(32).toString("hex");
    await prisma.session.create({ data: { sessionToken: t, userId, expires: new Date(Date.now() + 86400e3) } });
    return t;
  };
  console.log(JSON.stringify({ company: co.id, owner: await tok(owner.id), buyer: await tok(buyer.id) }));
}

main().finally(() => prisma.$disconnect());
