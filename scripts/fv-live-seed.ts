/**
 * Живой прогон слайса FV: шесть паспортов — по одному на каждый тип позиции.
 *
 * У всех шести нарочно заполнены **товарные** поля (штрихкод, состав, происхождение,
 * HS-код, размерная сетка, гарантия, экспортный блок, группы ограничений, бренд):
 * проверяем, что карточка показывает их только там, где они бывают, а данные при этом
 * целы — паспорт ничего не теряет от того, что блок не рисуется.
 *
 * Снимки — настоящие кадры Sangita: вертикальный 990×1646 и горизонтальные 1320×726.
 * Убирается `scripts/fv-live-clean.ts`.
 */
import { prisma } from "@/lib/prisma";
import { randomBytes } from "node:crypto";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const TAG = "fvlive";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? "/var/www/trientes-uploads/products";
const SRC_V = "/var/www/trientes-uploads/products/cmx0qsvmx000opjb2mocho1xz/dd1ae3e98ebc6cd42ea6eeaecd8d96cb.jpg";
const SRC_H = "/var/www/trientes-uploads/ads/cmx0qsvmx000opjb2mocho1xz/4db04ff465dabe66d18d86735b292bb1.jpg";

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "FV live owner", role: "USER" },
  });
  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: "FV live GmbH",
      displayName: "FV live студия",
      country: "AT",
      countryCode: "AT",
      city: "Wien",
      status: "APPROVED",
      category: "wellness",
    },
  });
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: owner.id, role: "OWNER" },
  });

  const dir = join(ROOT, company.id);
  await mkdir(dir, { recursive: true });
  const vName = `${randomBytes(16).toString("hex")}.jpg`;
  const hName = `${randomBytes(16).toString("hex")}.jpg`;
  await copyFile(SRC_V, join(dir, vName));
  await copyFile(SRC_H, join(dir, hName));
  const photos = [
    { url: `/uploads/products/${company.id}/${vName}`, w: 990, h: 1646 },
    { url: `/uploads/products/${company.id}/${hName}`, w: 1320, h: 726 },
  ];

  const kinds = [
    { kind: "GOODS" as const, name: "FV живой товар", unit: "pcs", gtin: "4006381333931" },
    { kind: "DIGITAL" as const, name: "FV живой цифровой", unit: "license", gtin: null },
    { kind: "SERVICE" as const, name: "FV живая услуга", unit: "service", gtin: null },
    { kind: "CLASS" as const, name: "FV живое занятие", unit: "place", gtin: null },
    { kind: "BOOKING" as const, name: "FV живая бронь", unit: "hour", gtin: null },
    { kind: "PASS" as const, name: "FV живой абонемент", unit: "visit", gtin: null },
  ];

  for (const k of kinds) {
    const p = await prisma.product.create({
      data: {
        slug: `${TAG}-${k.kind.toLowerCase()}`,
        name: k.name,
        kind: k.kind,
        category: "services",
        language: "ru",
        description: "Описание для живого прогона слайса FV. Проверяем, какие блоки видит покупатель.",
        usage: "Как этим пользуются — применение заполнено у всех шести.",
        // Ниже — нарочно товарные поля у всех типов: данные целы, а рисуются по правилу.
        ingredients: "Состав: вода, сахар",
        gtin: k.gtin,
        brand: "FV бренд",
        brandWebsite: "https://example.org",
        manufacturerName: "FV завод",
        originCountry: "AT",
        materials: [{ material: "Дуб", country: "SI" }],
        supplyChain: [{ stage: "production", country: "AT" }],
        hsCode: "851671",
        sizeChart: { measureLabel: "Обхват груди", rows: [{ label: "M", eu: "38", measureCm: 92 }] },
        warrantyMonths: 24,
        warrantyTerms: "Гарантия производителя на живом прогоне.",
        exportClass: "DUAL_USE",
        exportCodes: "5A002",
        exportMinAge: 18,
        restrictions: ["alcohol"],
        photos,
        createdByCompanyId: company.id,
        publishedAt: new Date(),
        publishConsentVersion: "wpp-1",
        attributes: [{ key: "capacity", unit: "place", value: "15" }],
      },
    });
    await prisma.productOffer.create({
      data: {
        companyId: company.id,
        productId: p.id,
        price: 25,
        currency: "EUR",
        unit: k.unit,
        cashbackPercent: 5,
        status: "ACTIVE",
      },
    });
    console.log(`${k.kind}: /ru/product/${p.slug}`);
  }

  console.log(`company=${company.id} owner=${owner.id}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
