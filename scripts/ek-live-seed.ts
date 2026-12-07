/**
 * Посев живого прогона слайса EK (права на медиа).
 *
 * Своё временное предприятие, свой паспорт и свой материал: живые объекты для проверки
 * не трогаем — скрыть чужой кадр ради прогона нельзя.
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";

const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? "/var/www/trientes-uploads/products";
const AD_ROOT = process.env.AD_MEDIA_ROOT ?? "/var/www/trientes-uploads/ads";

/** Минимальный годный png 1×1 — настоящие байты, а не выдумка. */
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea735a09e0000000049454e44ae426082",
  "hex",
);

async function putFile(root: string, dir: string, name: string): Promise<string> {
  await mkdir(join(root, dir), { recursive: true });
  await writeFile(join(root, dir, name), PNG);
  return name;
}

async function main() {
  const tag = "eklive";
  const owner = await prisma.user.create({
    data: { username: `${tag}_owner`, name: "EK live owner", preferredLocale: "ru" },
  });
  const staff = await prisma.user.create({
    data: { username: `${tag}_staff`, name: "EK live staff", role: "STAFF", preferredLocale: "ru" },
  });
  await prisma.staffMember.create({
    data: {
      userId: staff.id,
      title: "media rights",
      accessReviewAt: new Date(Date.now() + 180 * 24 * 3600 * 1000),
    },
  });
  await prisma.staffGrant.create({ data: { userId: staff.id, queue: "mediaClaims", level: "APPROVE" } });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      displayName: "EK live лавка",
      legalName: "EK live s.r.o.",
      country: "CZ",
      city: "Praha",
      status: "APPROVED",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });

  const p1 = `${randomBytes(16).toString("hex")}.png`;
  const p2 = `${randomBytes(16).toString("hex")}.png`;
  await putFile(ROOT, company.id, p1);
  await putFile(ROOT, company.id, p2);
  const photo1 = `/uploads/products/${company.id}/${p1}`;
  const photo2 = `/uploads/products/${company.id}/${p2}`;

  const product = await prisma.product.create({
    data: {
      slug: `${tag}-tea`,
      name: "EK live чай",
      category: "food",
      language: "ru",
      description: "Паспорт живого прогона слайса EK: кадры настоящие, предприятие временное.".repeat(3),
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
      photos: [{ url: photo1 }, { url: photo2 }],
    },
  });

  // Реестр согласий: кадры «загружены» владельцем с согласием (как это делает маршрут).
  for (const path of [photo1, photo2]) {
    await prisma.mediaAsset.create({
      data: {
        path,
        kind: "PHOTO",
        surface: "PRODUCT",
        uploaderUserId: owner.id,
        companyId: company.id,
        consentVersion: "media-1",
        bytes: PNG.length,
      },
    });
  }

  // Материал рекламы на два кадра: проверяем пересчёт обложки и архив при снятии всех.
  const a1 = `${randomBytes(16).toString("hex")}.png`;
  const a2 = `${randomBytes(16).toString("hex")}.png`;
  await putFile(AD_ROOT, company.id, a1);
  await putFile(AD_ROOT, company.id, a2);
  const slide1 = `/uploads/ads/${company.id}/${a1}`;
  const slide2 = `/uploads/ads/${company.id}/${a2}`;
  const ad = await prisma.companyAd.create({
    data: {
      companyId: company.id,
      title: "EK live баннер",
      body: "Материал живого прогона.",
      language: "ru",
      mediaKind: "IMAGE",
      mediaUrl: slide1,
      slides: [
        { kind: "IMAGE", url: slide1, posterUrl: null },
        { kind: "IMAGE", url: slide2, posterUrl: null },
      ],
      status: "PUBLISHED",
      createdById: owner.id,
    },
  });
  for (const path of [slide1, slide2]) {
    await prisma.mediaAsset.create({
      data: {
        path,
        kind: "PHOTO",
        surface: "AD",
        uploaderUserId: owner.id,
        companyId: company.id,
        consentVersion: "media-1",
      },
    });
  }

  console.log(
    JSON.stringify(
      {
        ownerId: owner.id,
        staffId: staff.id,
        companyId: company.id,
        productId: product.id,
        productSlug: product.slug,
        photo1,
        photo2,
        adId: ad.id,
        slide1,
        slide2,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
