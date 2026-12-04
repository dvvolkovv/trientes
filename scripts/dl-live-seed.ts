/**
 * Посев живого прогона слайса DL (баннер-экран паспорта и аудиоверсия по главам).
 * Снимает `dl-live-clean.ts`.
 *
 *   npx tsx scripts/dl-live-seed.ts
 *
 * Своё предприятие — живых мерчантов прогон не трогает. Нужны разом: паспорт со всеми
 * пятью каналами (фото, видео, применение, инструкция-pdf, акция), паспорт-минимум
 * (у него каналов почти нет — проверка «пустых кнопок не бывает») и сотрудник без права
 * на паспорт: студии озвучки он видеть не должен.
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "dllive";
const PASSWORD = "dl-live-pass-4417";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

/** Однопиксельный png и минимальный pdf: прогон смотрит на каналы, не на картинку. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n", "latin1");

async function user(suffix: string, name: string) {
  const row = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      role: "USER",
      passwordHash: await hashPassword(PASSWORD),
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({ data: { sessionToken: token, userId: row.id, expires: new Date(Date.now() + 864e5) } });
  return { id: row.id, token };
}

async function main() {
  const owner = await user("owner", "DL live owner");
  const keeper = await user("keeper", "DL live keeper");

  const mine = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} s.r.o.`,
      displayName: `${TAG} studio`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона DL.",
      category: "wellness",
      timezone: "Europe/Prague",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  const dir = join(ROOT, mine.id);
  await mkdir(dir, { recursive: true });
  const photo1 = `${randomBytes(16).toString("hex")}.png`;
  const photo2 = `${randomBytes(16).toString("hex")}.png`;
  const manual = `${randomBytes(16).toString("hex")}.pdf`;
  await Promise.all([
    writeFile(join(dir, photo1), PNG),
    writeFile(join(dir, photo2), PNG),
    writeFile(join(dir, manual), PDF),
  ]);
  const url = (name: string) => `/uploads/products/${mine.id}/${name}`;

  const point = await prisma.companyPoint.create({
    data: {
      companyId: mine.id,
      name: `${TAG} студия`,
      type: "SALES_OFFICE",
      status: "APPROVED",
      countryCode: "CZ",
      city: "Prague",
      address: "Dlouhá 14",
      lat: 50.0885,
      lon: 14.4235,
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });

  // Паспорт со всем: у него должны быть все пять каналов экрана.
  const rich = await prisma.product.create({
    data: {
      slug: `${TAG}-hatha`,
      kind: "CLASS",
      name: `${TAG} хатха-йога`,
      brand: `${TAG} studio`,
      category: "services",
      language: "ru",
      description:
        "Спокойная практика на час: дыхание, вытяжение и простые асаны в неспешном темпе. " +
        "Занятие идёт в малой группе, инструктор поправляет каждого.",
      usage:
        "Приходите за десять минут до начала, чтобы переодеться. Коврики есть в студии. " +
        "Последний приём пищи — за два часа до практики.",
      attributes: [
        { key: "forWhom", value: "Для тех, кто начинает с нуля, и для возвращающихся после перерыва" },
        { key: "level", value: "beginner" },
        { key: "duration", value: "60", unit: "min" },
        { key: "capacity", value: "12", unit: "place" },
        { key: "bringWith", value: "Удобная одежда и бутылка воды" },
        { key: "contraindications", value: "Обострение болезней спины — сначала к врачу" },
      ],
      photos: [{ url: url(photo1) }, { url: url(photo2), label: "Зал" }],
      documents: [{ kind: "manual", url: url(manual), label: "Программа курса" }],
      createdByCompanyId: mine.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });

  await prisma.productOffer.create({
    data: {
      companyId: mine.id,
      productId: rich.id,
      price: 20,
      currency: "EUR",
      unit: "place",
      cashbackPercent: 3,
      status: "ACTIVE",
      saleRules: "Оплата на месте.",
    },
  });

  const now = new Date();
  await prisma.merchantPromo.create({
    data: {
      companyId: mine.id,
      productId: rich.id,
      title: `${TAG} первое занятие за полцены`,
      body: "Приходите на пробную практику: первое занятие стоит вдвое меньше.",
      startsAt: new Date(now.getTime() - 3600_000),
      endsAt: new Date(now.getTime() + 7 * 864e5),
    },
  });

  // Паспорт-минимум: ни применения, ни инструкции, ни акции — каналов почти нет.
  const bare = await prisma.product.create({
    data: {
      slug: `${TAG}-mat`,
      kind: "GOODS",
      name: `${TAG} коврик`,
      category: "home",
      language: "ru",
      description: "Коврик для практики.",
      photos: [{ url: url(photo1) }],
      createdByCompanyId: mine.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });

  // Сотрудник без права на паспорт: студии озвучки он видеть не должен.
  const role = await prisma.companyTeamRole.create({
    data: { companyId: mine.id, name: `${TAG} кладовщик`, permissions: { warehouses: "EDIT" } },
    select: { id: true },
  });
  await prisma.companyMember.create({ data: { companyId: mine.id, userId: keeper.id, role: "VIEWER", roleId: role.id } });

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        owner: { id: owner.id, token: owner.token },
        keeper: { id: keeper.id, token: keeper.token },
        company: mine.id,
        point: point.id,
        rich,
        bare,
        files: { photo1: url(photo1), manual: url(manual) },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
