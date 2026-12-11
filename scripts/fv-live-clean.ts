/** Уборка живого прогона FV: шесть паспортов, предприятие, запись и файлы снимков. */
import { prisma } from "@/lib/prisma";
import { rm } from "node:fs/promises";
import { join } from "node:path";

const TAG = "fvlive";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? "/var/www/trientes-uploads/products";

async function main() {
  const owner = await prisma.user.findUnique({ where: { username: `${TAG}_owner` }, select: { id: true } });
  const company = await prisma.company.findFirst({ where: { legalName: "FV live GmbH" }, select: { id: true } });
  const products = await prisma.product.findMany({
    where: { slug: { startsWith: `${TAG}-` } },
    select: { id: true, slug: true },
  });

  await prisma.productOffer.deleteMany({ where: { productId: { in: products.map((p) => p.id) } } });
  await prisma.product.deleteMany({ where: { id: { in: products.map((p) => p.id) } } });
  if (company) {
    await prisma.mediaAsset.deleteMany({ where: { companyId: company.id } });
    await prisma.companyMember.deleteMany({ where: { companyId: company.id } });
    await prisma.company.delete({ where: { id: company.id } });
    await rm(join(ROOT, company.id), { recursive: true, force: true });
  }
  if (owner) await prisma.user.delete({ where: { id: owner.id } });
  console.log(`убрано: паспортов ${products.length}, предприятие ${company?.id ?? "—"}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
