/**
 * Посев живого прогона слайса DT (варианты товара, ТЗ WPP 12.1). Снимает `dt-live-clean.ts`.
 *
 *   npx tsx scripts/dt-live-seed.ts
 *
 * Своё предприятие — живых мерчантов прогон не трогает. Нужны: опубликованная модель
 * (к ней заводятся варианты), черновик модели (проверить, что вариант остаётся
 * черновиком и публикуется вместе с ней одной подписью), полка для остатка одного
 * варианта, второе предприятие-сосед (ему раздела вариантов быть не должно: у чужой
 * хозяйской модели правка идёт предложением) и модератор очереди `products` (снятие
 * модели обязано снимать и варианты).
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { sealSecret } from "../src/lib/mfa/secret-store";

const TAG = "dtlive";
const PASSWORD = "dt-live-pass-7731";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

async function user(suffix: string, name: string, role: "USER" | "STAFF" = "USER", mfa = false) {
  const row = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      role,
      passwordHash: await hashPassword(PASSWORD),
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: row.id, expires: new Date(Date.now() + 864e5), mfaAt: mfa ? new Date() : null },
  });
  return { id: row.id, token };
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
      description: "Временное предприятие живого прогона DT.",
      category: "shop",
      timezone: "Europe/Prague",
      members: { create: [{ userId: ownerId, role: "OWNER" }] },
    },
    select: { id: true },
  });
}

async function main() {
  const owner = await user("owner", "DT live owner");
  const other = await user("other", "DT live neighbour");
  const mod = await user("mod", "DT live moderator", "STAFF", true);

  await prisma.staffMember.create({
    data: { userId: mod.id, title: "DT live reviewer", invitedById: owner.id, accessReviewAt: new Date(Date.now() + 180 * 864e5) },
  });
  await prisma.staffGrant.create({ data: { userId: mod.id, queue: "products", level: "APPROVE" } });
  await prisma.staffMfa.create({
    data: { userId: mod.id, kind: "TOTP", secretEnc: sealSecret(randomBytes(20)), confirmedAt: new Date() },
  });

  const mine = await company(owner.id, "shop", "лавка");
  const neighbour = await company(other.id, "neigh", "сосед");

  // Точка и полка: остаток принадлежит варианту, и это видно на его странице.
  const point = await prisma.companyPoint.create({
    data: {
      companyId: mine.id,
      type: "SHOP",
      name: `${TAG} полка в центре`,
      status: "APPROVED",
      countryCode: "CZ",
      city: "Prague",
      address: "Dlouhá 14",
      lat: 50.0885,
      lon: 14.4245,
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });
  const shelf = await prisma.warehouse.create({
    data: { companyId: mine.id, kind: "SHELF", name: `${TAG} полка`, pointId: point.id },
    select: { id: true },
  });

  const dir = join(ROOT, mine.id);
  await mkdir(dir, { recursive: true });
  const photo = `${randomBytes(16).toString("hex")}.png`;
  await writeFile(join(dir, photo), PNG);
  const url = `/uploads/products/${mine.id}/${photo}`;

  const model = await prisma.product.create({
    data: {
      slug: `${TAG}-tshirt`,
      kind: "GOODS",
      category: "clothing",
      language: "ru",
      name: `${TAG} футболка хлопковая`,
      brand: `${TAG} studio`,
      description:
        "Футболка из плотного хлопка, плетение джерси, двести грамм на квадратный метр. Шьётся в Чехии, держит форму после стирки при сорока градусах.",
      usage: "Стирать при сорока градусах, не сушить в машине.",
      attributes: [{ key: "material", value: "хлопок" }],
      photos: [{ url }],
      createdByCompanyId: mine.id,
      ownerCompanyId: mine.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    } as never,
    select: { id: true, slug: true },
  });

  // Черновик модели: его варианты обязаны остаться черновиками и уйти в облако вместе с
  // ним одной подписью.
  const draft = await prisma.product.create({
    data: {
      slug: `${TAG}-mug`,
      kind: "GOODS",
      category: "home",
      language: "ru",
      name: `${TAG} кружка керамическая`,
      description:
        "Кружка из белой керамики с матовой глазурью, годится для посудомоечной машины и микроволновой печи, объём указан в варианте.",
      photos: [{ url }],
      createdByCompanyId: mine.id,
      ownerCompanyId: mine.id,
      publishedAt: null,
    } as never,
    select: { id: true, slug: true },
  });

  console.log(
    JSON.stringify(
      {
        companyId: mine.id,
        neighbourCompanyId: neighbour.id,
        owner: { id: owner.id, token: owner.token, username: `${TAG}_owner` },
        other: { id: other.id, token: other.token },
        mod: { id: mod.id, token: mod.token },
        password: PASSWORD,
        model,
        draft,
        shelfId: shelf.id,
        pointId: point.id,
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
