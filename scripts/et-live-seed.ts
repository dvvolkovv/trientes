/**
 * Посев живого прогона слайса ET (соцсети бренда, ТЗ WPP 23.2): владелец, предприятие,
 * опубликованный паспорт с ценой и фото (для превью в соцсетях), его вариант (ссылки
 * бренда он обязан наследовать от модели) и черновик (у него превью общее, снаружи его
 * нет).
 *
 * Уборка — `scripts/et-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";
import { mkdirSync, copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const TAG = "etlive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

/** Настоящий файл в нашем корне: превью читает его с диска (`ogLogoSource`). */
function seedPhoto(companyId: string): string {
  const root = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");
  const dir = join(root, companyId);
  mkdirSync(dir, { recursive: true });
  const src = join(process.cwd(), "public", "logo.png");
  const name = "etliveframe.png";
  if (existsSync(src)) copyFileSync(src, join(dir, name));
  return `/uploads/products/${companyId}/${name}`;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "ET владелец", preferredLocale: "ru", role: "USER" },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} shop s.r.o.`,
      displayName: `${TAG} лавка`,
      country: "CZ",
      countryCode: "CZ",
      city: "Praha",
      status: "APPROVED",
      timezone: "Europe/Prague",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });

  const photo = seedPhoto(company.id);

  const tea = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      name: `${TAG} чай зелёный`,
      brand: "Zelen",
      kind: "GOODS",
      category: "food",
      language: "ru",
      description:
        "Товар набран ради живого прогона ссылок бренда и будет убран вместе с записью владельца.",
      photos: [{ url: photo }] as never,
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
  });

  const variant = await prisma.product.create({
    data: {
      slug: `${TAG}-tea-m`,
      name: `${TAG} чай зелёный · 250 г`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description: "",
      parentId: tea.id,
      variantValues: [{ key: "weight", label: "Вес", value: "250 г" }] as never,
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
  });

  const draft = await prisma.product.create({
    data: {
      slug: `${TAG}-draft`,
      name: `${TAG} черновик`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description: "",
      createdByCompanyId: company.id,
    },
  });

  const offer = await prisma.productOffer.create({
    data: {
      companyId: company.id,
      productId: tea.id,
      price: "9.50",
      currency: "EUR",
      unit: "pcs",
      status: "ACTIVE",
    },
  });

  console.log(
    JSON.stringify(
      {
        owner: { id: owner.id, session: await session(owner.id), companyId: company.id },
        tea: { id: tea.id, slug: tea.slug, offerId: offer.id, photo },
        variant: { id: variant.id, slug: variant.slug },
        draft: { id: draft.id, slug: draft.slug },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
