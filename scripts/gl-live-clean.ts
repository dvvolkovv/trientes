/**
 * Уборка живого прогона GL. Сносит строки и **файлы**: приватные черновики заданий и
 * сохранённые кадры паспорта (их nginx отдаёт из публичного корня — оставить их значило
 * бы оставить на выдаче картинки, которых нет ни в одном паспорте).
 */
import { rm } from "node:fs/promises";
import path from "node:path";
import { prisma } from "../src/lib/prisma";

const TAG = "gllive";
const DRAFT_ROOT = process.env.PRODUCT_IMAGE_DRAFT_ROOT ?? "/var/www/trientes-private/product-images";
const MEDIA_ROOT = process.env.PRODUCT_MEDIA_ROOT ?? "/var/www/trientes-uploads/products";

async function main() {
  const companies = await prisma.company.findMany({
    where: { displayName: { startsWith: `${TAG} ` } },
    select: { id: true },
  });
  const companyIds = companies.map((c) => c.id);
  const jobs = await prisma.productImageJob.findMany({
    where: { companyId: { in: companyIds } },
    select: { id: true },
  });

  // Файлы — до строк: номера заданий известны только пока строки живы.
  for (const job of jobs) await rm(path.join(DRAFT_ROOT, job.id), { recursive: true, force: true });
  for (const id of companyIds) await rm(path.join(MEDIA_ROOT, id), { recursive: true, force: true });

  const assets = await prisma.mediaAsset.deleteMany({ where: { companyId: { in: companyIds } } });
  const products = await prisma.product.deleteMany({ where: { slug: { startsWith: `${TAG}-` } } });
  const gone = await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  const users = await prisma.user.deleteMany({ where: { username: { startsWith: `${TAG}_` } } });

  console.log(
    JSON.stringify(
      {
        jobs: jobs.length,
        drafts: jobs.length,
        assets: assets.count,
        products: products.count,
        companies: gone.count,
        users: users.count,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
