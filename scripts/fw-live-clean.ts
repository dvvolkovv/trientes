import "dotenv/config";
import { prisma } from "@/lib/prisma";
const TAG = "fwlive";
async function main() {
  const companies = await prisma.company.findMany({ where: { legalName: { startsWith: "FW live" } }, select: { id: true } });
  const ids = companies.map((c) => c.id);
  await prisma.productOffer.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.product.deleteMany({ where: { slug: { startsWith: `${TAG}-` } } });
  await prisma.companyPoint.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.companyMember.deleteMany({ where: { companyId: { in: ids } } });
  await prisma.company.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: `${TAG}_` } } });
  console.log("cleaned", ids.length, "companies");
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
