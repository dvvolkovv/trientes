/**
 * Посев живого прогона слайса DG (тип позиции, шаблон атрибутов, уровни L1–L4).
 * Снимает `dg-live-clean.ts`.
 *
 *   npx tsx scripts/dg-live-seed.ts
 *
 * Своё предприятие — живых мерчантов прогон не трогает. Нужны три состояния разом:
 * товар на L1 (только имя и кадр), товар на L3 (всё, кроме подтверждения эксперта) и
 * **занятие** — у него нет и не может быть штрихкода, и именно на нём проверяется, что
 * лестница его не требует.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "dglive";
const PASSWORD = "dg-live-pass-7731";

async function main() {
  const hash = await hashPassword(PASSWORD);
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_owner`,
      name: "DG live owner",
      role: "USER",
      passwordHash: hash,
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_owner`, type: "credentials" } },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({ data: { sessionToken: token, userId: user.id, expires: new Date(Date.now() + 864e5) } });

  const company = await prisma.company.create({
    data: {
      ownerUserId: user.id,
      legalName: `${TAG} s.r.o.`,
      displayName: `${TAG} studio`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона DG.",
      category: "wellness",
      timezone: "Europe/Prague",
      members: { create: [{ userId: user.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  // L1: имя и один кадр, больше ничего — паспорт публикуется, но лестница просит описание.
  const bare = await prisma.product.create({
    data: {
      slug: `${TAG}-bare`,
      kind: "GOODS",
      name: `${TAG} коврик`,
      category: "home",
      language: "ru",
      description: "Короткое описание.",
      photos: [{ url: "/uploads/products/dglive/seed1.png" }],
      createdByCompanyId: company.id,
    },
    select: { id: true, slug: true },
  });

  // L3: всё, что мы умеем проверить, кроме подтверждения эксперта.
  const full = await prisma.product.create({
    data: {
      slug: `${TAG}-mat`,
      kind: "GOODS",
      name: `${TAG} коврик для йоги`,
      brand: "DG",
      manufacturerName: "DG Manufacture",
      category: "home",
      language: "ru",
      gtin: "4006381333931",
      description:
        "Коврик для йоги из натурального каучука, 183 на 61 сантиметр, толщина 4 миллиметра. " +
        "Не скользит на влажном полу, держит форму после скручивания, пахнет каучуком первые дни.",
      usage: "Протирать влажной тканью без мыла, хранить свёрнутым, не держать на солнце.",
      attributes: [
        { key: "dimensions", value: "183 × 61 см" },
        { key: "model", value: "DG-4" },
        { key: "weight", value: "2400", unit: "g" },
        { key: "countryOfOrigin", value: "Австрия" },
      ],
      photos: [{ url: "/uploads/products/dglive/seed2.png" }],
      documents: [{ kind: "certificate", url: "/uploads/products/dglive/seed3.pdf", label: "Сертификат" }],
      createdByCompanyId: company.id,
    },
    select: { id: true, slug: true },
  });

  // Занятие: штрихкода нет и быть не может, единица — место.
  const klass = await prisma.product.create({
    data: {
      slug: `${TAG}-hatha`,
      kind: "CLASS",
      name: `${TAG} хатха-йога, 60 минут`,
      category: "services",
      language: "ru",
      description:
        "Групповое занятие хатха-йогой на шестьдесят минут: разминка, асаны стоя, работа с дыханием и " +
        "расслабление в конце. Подходит тем, кто приходит впервые, и тем, кто занимается давно.",
      usage: "Не заниматься в первые дни простуды и при травмах позвоночника без разрешения врача.",
      attributes: [
        { key: "style", value: "Хатха" },
        { key: "level", value: "beginner" },
        { key: "duration", value: "60", unit: "min" },
        { key: "format", value: "studio" },
        { key: "capacity", value: "12", unit: "place" },
        { key: "forWhom", value: "Для начинающих и продолжающих" },
      ],
      photos: [{ url: "/uploads/products/dglive/seed4.png" }],
      createdByCompanyId: company.id,
    },
    select: { id: true, slug: true },
  });

  await prisma.productOffer.create({
    data: { companyId: company.id, productId: klass.id, price: 20, currency: "EUR", unit: "place", status: "ACTIVE" },
  });

  console.log(JSON.stringify({ token, companyId: company.id, bare: bare.slug, full: full.slug, klass: klass.slug, password: PASSWORD }, null, 2));
}

main().finally(() => prisma.$disconnect());
