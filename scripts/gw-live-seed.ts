/**
 * Посев живого прогона слайса GW: человек с сеансом и предприятие с товаром по
 * цене — чтобы проверить панель у вошедшего, липкую полосу «Купить» над ней и
 * полосу трёх экранов карточки предприятия. Убирается `gw-live-clean.ts`.
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";

const TAG = "gwlive";

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "GW live owner", role: "USER" },
  });
  const token = randomUUID();
  await prisma.session.create({
    data: {
      userId: owner.id,
      sessionToken: token,
      expires: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });

  const co = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      displayName: "GW live лавка",
      legalName: "GW live GmbH",
      status: "APPROVED",
      country: "Austria",
      countryCode: "AT",
      city: "Вена",
      address: "Fleischmarkt 16, 1010 Wien",
      activities: ["goods"],
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });
  const point = await prisma.companyPoint.create({
    data: {
      companyId: co.id,
      name: "GW live полка",
      type: "SHOP",
      status: "APPROVED",
      lat: 48.2104257,
      lon: 16.3767041,
      city: "Вена",
      countryCode: "AT",
      address: "Fleischmarkt 16",
      timezone: "Europe/Vienna",
    },
  });
  const warehouse = await prisma.warehouse.create({
    data: { companyId: co.id, name: "GW live полка", kind: "SHELF", pointId: point.id },
  });

  const product = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      name: "GW live чай",
      kind: "GOODS",
      category: "food",
      language: "ru",
      description:
        "Зелёный листовой чай из горных садов: мягкий вкус, свежий аромат и ровная заварка даже на третьем проливе. Подходит и для утренней чашки, и для долгого чаепития.",
      photos: [{ url: "/uploads/products/cmx0qsvmx000opjb2mocho1xz/dd1ae3e98ebc6cd42ea6eeaecd8d96cb.jpg" }],
      createdByCompanyId: co.id,
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
    },
  });
  await prisma.productOffer.create({
    data: {
      companyId: co.id,
      productId: product.id,
      price: 9.5,
      currency: "EUR",
      unit: "pcs",
      cashbackPercent: 3,
      sellCountries: ["AT"],
      sellChannels: ["offline"],
    },
  });
  await prisma.stockBalance.create({
    data: { warehouseId: warehouse.id, productId: product.id, qty: 12, lotKey: "" },
  });

  // Лента уведомлений: вкладка «Уведомления» должна вести в непустой раздел.
  await prisma.userNotification.create({
    data: {
      userId: owner.id,
      source: "platform",
      title: "GW live: проверка панели",
      body: "Строка ленты, чтобы вкладка вела не в пустой экран.",
      url: `/ru/cabinet`,
    },
  });

  console.log(JSON.stringify({ owner: owner.username, session: token, company: co.id, product: product.slug }, null, 2));
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
