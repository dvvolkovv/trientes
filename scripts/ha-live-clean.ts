/** Уборка живого прогона слайса HA: записи, предприятие, паспорт и профиль страны прогона. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const users = await prisma.user.findMany({
    where: { username: { startsWith: "halive_" } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  const companies = await prisma.company.findMany({
    where: { displayName: { startsWith: "halive" } },
    select: { id: true },
  });

  for (const c of companies) {
    await prisma.productOffer.deleteMany({ where: { companyId: c.id } });
    await prisma.product.deleteMany({ where: { createdByCompanyId: c.id } });
    await prisma.company.delete({ where: { id: c.id } });
  }
  await prisma.product.deleteMany({ where: { slug: { startsWith: "halive-" } } });
  // Профиль страны прогона: Португалию заводил прогон, живых предприятий в ней нет.
  await prisma.countryProfile.deleteMany({ where: { country: "PT" } });
  await prisma.adminAuditLog.deleteMany({ where: { actorId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });

  console.log(JSON.stringify({ users: ids.length, companies: companies.length }, null, 2));
  await prisma.$disconnect();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
