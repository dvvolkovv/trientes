/** Уборка живого прогона EC. Каскады снимают уроки, доступы, устройства и чеки. */
import { prisma } from "../src/lib/prisma";
import { rm } from "node:fs/promises";
import { COURSE_MEDIA_ROOT } from "../src/lib/courses/media";
import { join } from "node:path";

const TAG = "eclive";

async function main() {
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: `${TAG}-` } },
    select: { id: true, lessons: { select: { videoPath: true } } },
  });
  for (const p of products) {
    for (const l of p.lessons) {
      if (l.videoPath) await rm(join(COURSE_MEDIA_ROOT, l.videoPath), { force: true }).catch(() => {});
    }
  }
  const deletedProducts = await prisma.product.deleteMany({ where: { slug: { startsWith: `${TAG}-` } } });
  const companies = await prisma.company.findMany({
    where: { legalName: { startsWith: `${TAG} ` } },
    select: { id: true },
  });
  for (const c of companies) await prisma.company.delete({ where: { id: c.id } });
  const users = await prisma.user.deleteMany({ where: { username: { startsWith: `${TAG}_` } } });
  console.log(JSON.stringify({ products: deletedProducts.count, companies: companies.length, users: users.count }));
}

main().finally(() => prisma.$disconnect());
