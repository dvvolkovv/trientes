/**
 * Посев живого прогона слайса DU (массовая загрузка номенклатуры, ТЗ WPP 12.2).
 * Снимает `du-live-clean.ts`.
 *
 *   npx tsx scripts/du-live-seed.ts
 *
 * Своё предприятие — живых мерчантов прогон не трогает. Нужны: наше предприятие с
 * правом на цену (владелец), кладовщик **без** права на цену (файл со столбцами цен
 * обязан быть отвергнут вслух), опубликованный паспорт соседа (строка файла должна
 * подключиться к нему, а не завести второй), свой паспорт с живым предложением (круг
 * «выгрузил — поправил — загрузил») и чужой черновик со штрихкодом (такую строку мы не
 * принимаем честным кодом, а не «не найдено»).
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "dulive";
const PASSWORD = "du-live-pass-4412";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

async function user(suffix: string, name: string) {
  const row = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      passwordHash: await hashPassword(PASSWORD),
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: row.id, expires: new Date(Date.now() + 864e5) },
  });
  return { id: row.id, token, username: `${TAG}_${suffix}` };
}

async function company(ownerId: string, suffix: string, label: string) {
  return prisma.company.create({
    data: {
      ownerUserId: ownerId,
      legalName: `${TAG} ${suffix} s.r.o.`,
      displayName: `${TAG} ${label}`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона DU.",
      category: "shop",
      timezone: "Europe/Prague",
      members: { create: [{ userId: ownerId, role: "OWNER" }] },
    },
    select: { id: true },
  });
}

async function main() {
  const owner = await user("owner", "DU live owner");
  const keeper = await user("keeper", "DU live keeper");
  const other = await user("other", "DU live neighbour");

  const mine = await company(owner.id, "shop", "лавка");
  const neighbour = await company(other.id, "neigh", "сосед");

  // Кладовщик: товары правит, цену — нет. Файл со столбцами цен у него обязан быть
  // отвергнут всем файлом, а не применён наполовину.
  const role = await prisma.companyTeamRole.create({
    data: { companyId: mine.id, name: `${TAG} кладовщик`, permissions: { products: "EDIT", warehouses: "EDIT" } as never },
    select: { id: true },
  });
  await prisma.companyMember.create({
    data: { companyId: mine.id, userId: keeper.id, role: "VIEWER", roleId: role.id },
  });

  const dir = join(ROOT, mine.id);
  await mkdir(dir, { recursive: true });
  const photo = `${randomBytes(16).toString("hex")}.png`;
  await writeFile(join(dir, photo), PNG);
  const url = `/uploads/products/${mine.id}/${photo}`;

  // Паспорт соседа: строка файла с его штрихкодом должна подключиться к нему.
  const neighbourProduct = await prisma.product.create({
    data: {
      slug: `${TAG}-cola`,
      kind: "GOODS",
      category: "drinks",
      language: "ru",
      name: `${TAG} кола классическая`,
      brand: `${TAG} brand`,
      gtin: "5449000000996",
      description:
        "Газированный напиток в жестяной банке, объём триста тридцать миллилитров, сахар и натуральные ароматизаторы.",
      photos: [{ url }],
      createdByCompanyId: neighbour.id,
      ownerCompanyId: neighbour.id,
      publishedAt: new Date(),
      publishedById: other.id,
      publishConsentVersion: "wpp-1",
    } as never,
    select: { id: true, slug: true },
  });

  // Свой паспорт с живым предложением и артикулом: его строка выгрузки должна вернуться
  // загрузкой и поправить цену, а не завести второй паспорт.
  const myProduct = await prisma.product.create({
    data: {
      slug: `${TAG}-chai`,
      kind: "GOODS",
      category: "drinks",
      language: "ru",
      name: `${TAG} чай зелёный листовой`,
      description:
        "Листовой зелёный чай из провинции Чжэцзян, сбор весенний, упаковка двести пятьдесят грамм в фольге.",
      photos: [{ url }],
      createdByCompanyId: mine.id,
      ownerCompanyId: mine.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    } as never,
    select: { id: true, slug: true },
  });
  await prisma.productOffer.create({
    data: {
      companyId: mine.id,
      productId: myProduct.id,
      sku: "CHAI-250",
      price: new Prisma.Decimal("9.90"),
      currency: "EUR",
      unit: "pcs",
      cashbackPercent: new Prisma.Decimal("3"),
    },
    select: { id: true },
  });

  // Чужой черновик со штрихкодом: его код занят, подключиться к нему нельзя — у строки
  // обязан быть свой честный отказ.
  const foreignDraft = await prisma.product.create({
    data: {
      slug: `${TAG}-secret`,
      kind: "GOODS",
      category: "home",
      language: "ru",
      name: `${TAG} чужой черновик`,
      gtin: "4006381333931",
      description: "Черновик соседа: снаружи его нет, и штрихкод он держит.",
      createdByCompanyId: neighbour.id,
      publishedAt: null,
    } as never,
    select: { id: true, slug: true },
  });

  console.log(
    JSON.stringify(
      {
        companyId: mine.id,
        neighbourCompanyId: neighbour.id,
        owner,
        keeper,
        other: { id: other.id, token: other.token },
        password: PASSWORD,
        neighbourProduct,
        myProduct,
        foreignDraft,
        photoUrl: url,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
