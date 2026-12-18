/** Уборка живого прогона слайса HC. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { in: ["hclive_owner", "hclive_clerk"] } },
    select: { id: true },
  });
  const companies = await prisma.company.findMany({
    where: { legalName: "HC Live Lda" },
    select: { id: true },
  });
  for (const c of companies) {
    await prisma.productOffer.deleteMany({ where: { companyId: c.id } });
    await prisma.product.deleteMany({ where: { createdByCompanyId: c.id } });
    await prisma.company.delete({ where: { id: c.id } });
  }
  for (const u of users) await prisma.user.delete({ where: { id: u.id } });
  // Профиль страны прогона: заводили мы, живых предприятий в PT нет.
  await prisma.countryProfile.deleteMany({ where: { country: "PT" } });
  console.log("убрано");
  await prisma.$disconnect();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
