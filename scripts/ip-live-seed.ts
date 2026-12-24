/**
 * Посев живого прогона починки гостевого пути (главная, мягкая стена, вкладки профиля).
 *
 * Заводит одного временного человека с живым сеансом. Настоящую ссылку оплаты посев не
 * придумывает: номер `pl_…` выдаёт служба тому, у кого есть кошелёк, и подставлять свой
 * значило бы проверять выдумку. Состояние «подключено» проверяется отдельным шагом
 * прогона — записью строки руками, с пометкой в выводе.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";

const TAG = "ipliv";

async function main() {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_pay`,
      name: "IP live",
      email: `${TAG}@example.test`,
      role: "USER",
      preferredLocale: "ru",
    },
  });
  const token = randomBytes(24).toString("hex");
  await prisma.session.create({
    data: {
      sessionToken: token,
      userId: user.id,
      expires: new Date(Date.now() + 7 * 24 * 3600 * 1000),
      createdAt: new Date(),
    },
  });
  console.log(JSON.stringify({ userId: user.id, username: user.username, sessionToken: token }, null, 1));
  await prisma.$disconnect();
}

main();
