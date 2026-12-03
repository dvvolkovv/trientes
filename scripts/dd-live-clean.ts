/** Уборка живого прогона DD: предприятие и записи уходят каскадом. */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const companies = await prisma.company.deleteMany({ where: { legalName: "DD live s.r.o." } });
  const users = await prisma.user.deleteMany({ where: { username: { startsWith: "ddlive_" } } });
  console.log(JSON.stringify({ companies: companies.count, users: users.count }));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
