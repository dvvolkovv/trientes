/**
 * Живой прогон слайса JE (услуга и аренда на экране занятия). Убирается `je-live-clean.ts`.
 * Своя студия с залом и живой (пробной) ссылкой оплаты — живых мерчантов не трогаем.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";

const TAG = "jelive";

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "JE владелец", firstName: "Ирина", lastName: "Ветрова", role: "USER", preferredLocale: "ru" },
  });
  const buyer = await prisma.user.create({
    data: { username: `${TAG}_buyer`, name: "JE покупатель", role: "USER", preferredLocale: "ru" },
  });
  const co = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      displayName: "JE массажный салон",
      legalName: "JE salon GmbH",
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
      name: "JE салон",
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
    data: { companyId: co.id, linkId: "pl_JEliveTest01", merchantId: "m_jelive", merchantName: "JE live", unit: "EUR", checkedAt: new Date() },
  });
  const tok = async (userId: string) => {
    const t = randomBytes(32).toString("hex");
    await prisma.session.create({ data: { sessionToken: t, userId, expires: new Date(Date.now() + 86400e3) } });
    return t;
  };
  console.log(JSON.stringify({ company: co.id, owner: await tok(owner.id), buyer: await tok(buyer.id) }));
}

main().finally(() => prisma.$disconnect());
