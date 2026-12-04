/**
 * Уборка живого прогона слайса DM: временные записи, предприятия, паспорта и файлы.
 *
 *   npx tsx scripts/dm-live-clean.ts
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";

const TAG = "dmlive";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

async function main() {
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: TAG } },
    select: { id: true },
  });
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });

  // Фото отзывов лежат в общем корне медиа с приставкой `rv-` (решение § 2.8): собираем
  // их адреса **до** удаления строк, иначе файлы останутся мусором на диске.
  const withPhotos = await prisma.productReview.findMany({
    where: { OR: [{ companyId: { in: companies.map((c) => c.id) } }, { userId: { in: users.map((u) => u.id) } }] },
    select: { photos: true },
  });
  const photoFiles: string[] = [];
  for (const row of withPhotos) {
    if (!Array.isArray(row.photos)) continue;
    for (const item of row.photos as { url?: string }[]) {
      const url = item?.url ?? "";
      const name = url.startsWith("/uploads/products/") ? url.slice("/uploads/products/".length) : "";
      if (name && !name.includes("/") && !name.includes("..")) photoFiles.push(name);
    }
  }

  // Отзывы и вопросы уходят каскадом за паспортами и записями; явно гасим на случай,
  // если паспорт переживёт предприятие (правило BB).
  await prisma.productReview.deleteMany({ where: { OR: [{ companyId: { in: companies.map((c) => c.id) } }, { userId: { in: users.map((u) => u.id) } }] } });
  await prisma.productQuestion.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: `${TAG}-` } } });
  await prisma.adminNotification.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.staffGrant.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.staffMember.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
  await prisma.company.deleteMany({ where: { id: { in: companies.map((c) => c.id) } } });
  await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });

  for (const company of companies) {
    await rm(join(ROOT, company.id), { recursive: true, force: true });
  }
  for (const name of photoFiles) await rm(join(ROOT, name), { force: true });
  console.log(JSON.stringify({ companies: companies.length, users: users.length, photos: photoFiles.length }));
}

main().finally(() => prisma.$disconnect());
