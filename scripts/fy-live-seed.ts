/**
 * Посев живого прогона слайса FY: занятие с живым расписанием и товар со всеми
 * подробностями — чтобы было видно каждый ящик карточки в работе, а не пустые.
 * Убирается `fy-live-clean.ts`.
 */
import "dotenv/config";
import { prisma } from "@/lib/prisma";

const TAG = "fylive";

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "FY live owner", role: "USER" },
  });
  const co = await prisma.company.create({
    data: {
      ownerUserId: owner.id, displayName: "FY live студия", legalName: "FY live GmbH",
      status: "APPROVED", country: "Austria", countryCode: "AT", city: "Вена",
      address: "Fleischmarkt 16, 1010 Wien",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });
  const point = await prisma.companyPoint.create({
    data: {
      companyId: co.id, name: "FY live зал", type: "SALES_OFFICE", status: "APPROVED",
      lat: 48.2104257, lon: 16.3767041, city: "Вена", countryCode: "AT",
      address: "Fleischmarkt 16", timezone: "Europe/Vienna",
    },
  });

  const yoga = await prisma.rubric.findFirst({ where: { slug: "yoga" } });

  // ——— занятие: расписание, запись, места ———
  const klass = await prisma.product.create({
    data: {
      slug: `${TAG}-hatha`, name: "FY live хатха-йога", kind: "CLASS", category: "services",
      language: "ru", rubricId: yoga?.id ?? null,
      description:
        "Традиционная йога с вниманием к выравниванию, дыханию и балансу. Укрепляет тело, развивает гибкость и успокаивает ум через устойчивые позы и осознанное дыхание.",
      usage: "Приходите за десять минут до начала, коврик и полотенце можно взять на месте.",
      photos: [{ url: "/uploads/products/cmx0qsvmx000opjb2mocho1xz/dd1ae3e98ebc6cd42ea6eeaecd8d96cb.jpg" }],
      attributes: [
        { key: "level", value: "advanced" },
        { key: "duration", unit: "min", value: "90" },
        { key: "capacity", unit: "place", value: "15" },
        { key: "classLanguage", value: "RU/EN/DE" },
        { key: "bringWith", value: "Коврик, полотенце и бутылка воды" },
      ],
      createdByCompanyId: co.id, publishedAt: new Date(), publishConsentVersion: "wpp-1",
    },
  });
  const classOffer = await prisma.productOffer.create({
    data: {
      companyId: co.id, productId: klass.id, price: 25, currency: "EUR", unit: "place",
      cashbackPercent: 3, sellCountries: ["AT"], sellChannels: ["offline"],
    },
  });
  const day = 24 * 60 * 60 * 1000;
  for (const [i, seats] of [[2, 4], [4, 11], [6, 1]] as const) {
    await prisma.classSlot.create({
      data: {
        offerId: classOffer.id, productId: klass.id, companyId: co.id, pointId: point.id,
        startsAt: new Date(Date.now() + i * day), endsAt: new Date(Date.now() + i * day + 90 * 60 * 1000),
        timezone: "Europe/Vienna", capacity: 15, bookedSeats: 15 - seats,
      },
    });
  }

  // ——— товар: состав, свойства, сетка, гарантия, происхождение, сертификат ———
  const goods = await prisma.product.create({
    data: {
      slug: `${TAG}-mat`, name: "FY live коврик", kind: "GOODS", category: "sport",
      language: "ru", brand: "FY live", gtin: "4006381333931",
      description:
        "Коврик для йоги из натурального каучука. Держит руку на влажной поверхности, не скользит и не тянется, свёрнутый помещается в сумку.",
      ingredients: "Натуральный каучук, хлопковая прослойка.",
      usage: "После занятия протереть влажной тканью и сушить в развёрнутом виде.",
      photos: [{ url: "/uploads/products/cmx0qsvmx000opjb2mocho1xz/dd1ae3e98ebc6cd42ea6eeaecd8d96cb.jpg" }],
      attributes: [
        { key: "model", value: "Pro 4 мм" },
        { key: "weight", unit: "g", value: "2400" },
      ],
      sizeChart: {
        measureLabel: "Длина",
        rows: [
          { label: "S", EU: "38", US: "6", measureCm: 173 },
          { label: "L", EU: "42", US: "10", measureCm: 185 },
        ],
      },
      warrantyMonths: 24, warrantyTerms: "Гарантия на расслоение и потерю формы при обычном использовании.",
      manufacturerName: "FY live Manufaktur", originCountry: "DE", hsCode: "401699",
      materials: [{ material: "Каучук", country: "MY", supplier: "FY rubber" }],
      supplyChain: [{ stage: "production", country: "DE", company: "FY live Manufaktur" }],
      documents: [
        { url: "/uploads/products/fy/cert.pdf", kind: "other", label: "Сертификат CE",
          mark: "CE", docNumber: "2026/4471-TR", confirmedBy: "TÜV", linkUrl: "https://ec.europa.eu/" },
      ],
      createdByCompanyId: co.id, publishedAt: new Date(), publishConsentVersion: "wpp-1",
    },
  });
  const wh = await prisma.warehouse.create({
    data: { companyId: co.id, name: "FY live полка", kind: "SHELF", pointId: point.id, countryCode: "AT" },
  });
  await prisma.productOffer.create({
    data: {
      companyId: co.id, productId: goods.id, price: 49, currency: "EUR", unit: "pcs",
      cashbackPercent: 5, sellCountries: ["AT"], sellChannels: ["offline"],
    },
  });
  await prisma.stockBalance.create({
    data: { warehouseId: wh.id, productId: goods.id, qty: 7, lotKey: "", expiresAt: new Date("2999-01-01") },
  });

  console.log(JSON.stringify({ owner: owner.username, company: co.id, class: klass.slug, goods: goods.slug }, null, 1));
}

main().finally(() => prisma.$disconnect());
