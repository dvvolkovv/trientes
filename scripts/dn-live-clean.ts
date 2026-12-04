/**
 * Уборка живого прогона слайса DN: временные записи, предприятие, объявления и файлы.
 *
 *   npx tsx scripts/dn-live-clean.ts
 */
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";

const TAG = "dnlive";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

function fileName(url: string): string | null {
  const prefix = "/uploads/products/";
  if (!url.startsWith(prefix)) return null;
  const name = url.slice(prefix.length);
  return /^[A-Za-z0-9._-]+$/.test(name) ? name : null;
}

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: `${TAG}_` } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);

  // Кадры объявлений лежат в общем корне медиа с приставкой `mp-`: адреса собираются
  // **до** удаления строк, иначе файлы останутся мусором на диске (приём уборки DM).
  const minis = await prisma.miniPassport.findMany({
    where: { authorUserId: { in: ids } },
    select: { photos: true, videoUrl: true },
  });
  const files: string[] = [];
  for (const row of minis) {
    const list = Array.isArray(row.photos) ? (row.photos as unknown[]) : [];
    for (const item of list) {
      const name = typeof item === "string" ? fileName(item) : null;
      if (name) files.push(name);
    }
    const video = row.videoUrl ? fileName(row.videoUrl) : null;
    if (video) files.push(video);
  }

  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: TAG } },
    select: { id: true },
  });

  // Паспорта, заведённые переносом, и их предложения: паспорт переживает предприятие
  // (правило BB), поэтому гасим его явно, а не каскадом.
  const products = await prisma.product.findMany({
    where: { createdByCompanyId: { in: companies.map((c) => c.id) } },
    select: { id: true, photos: true },
  });
  for (const p of products) {
    const list = Array.isArray(p.photos) ? (p.photos as unknown[]) : [];
    for (const item of list) {
      const url =
        typeof item === "string" ? item : ((item as { url?: string } | null)?.url ?? "");
      const name = url ? fileName(url) : null;
      if (name) files.push(name);
    }
  }

  await prisma.miniPassport.deleteMany({ where: { authorUserId: { in: ids } } });
  await prisma.productOffer.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
  await prisma.product.deleteMany({ where: { id: { in: products.map((p) => p.id) } } });
  // Звонки о тестовом объявлении уходят **всем** сотрудникам платформы, включая
  // настоящих, — поэтому снимаются по виду, а не по автору (находка живого прогона).
  await prisma.adminNotification.deleteMany({ where: { kind: "MINI_REPORTED" } });
  await prisma.adminNotification.deleteMany({ where: { userId: { in: ids } } });
  await prisma.company.deleteMany({ where: { id: { in: companies.map((c) => c.id) } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });

  let removed = 0;
  for (const name of new Set(files)) {
    try {
      await unlink(join(ROOT, name));
      removed += 1;
    } catch {
      // Файла уже нет — это не беда уборки.
    }
  }

  console.log(
    `dn-live-clean: ${ids.length} users, ${companies.length} companies, ${products.length} products, ${removed} files`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
