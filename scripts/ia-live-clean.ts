/** Уборка живого прогона слайса IA: временная запись уходит каскадом. */
import { prisma } from "../src/lib/prisma";

async function main() {
  const r = await prisma.user.deleteMany({ where: { username: { startsWith: "ialive" } } });
  console.log(JSON.stringify({ usersDeleted: r.count }));
  await prisma.$disconnect();
}
main();
