/**
 * Посев живого прогона слайса FP (вложения, голосовые и точка в переписке).
 * Снимает `fp-live-clean.ts`.
 *
 *   npx tsx scripts/fp-live-seed.ts
 *
 * Трое: специалист с включённым профилем, заказчик и **посторонний** — он не сторона
 * нитки, и вложение должно отдать ему 404, а не «нет права» (правило DH).
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "fplive";
const PASSWORD = "fp-live-pass-4412";

async function mkUser(suffix: string, name: string, hash: string) {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      role: "USER",
      passwordHash: hash,
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: user.id, expires: new Date(Date.now() + 864e5) },
  });
  return { id: user.id, token };
}

async function main() {
  const hash = await hashPassword(PASSWORD);
  const pro = await mkUser("pro", "FP live мастер", hash);
  const customer = await mkUser("cust", "FP live заказчик", hash);
  const stranger = await mkUser("other", "FP live посторонний", hash);

  await prisma.specialistProfile.create({
    data: {
      userId: pro.id,
      enabled: true,
      skills: ["plumber"],
      headline: "Сантехник, выезд по городу",
      zoneLabel: "центр, Прага",
      zoneLat: 50.0874,
      zoneLon: 14.4213,
      radiusKm: 8,
      timezone: "Europe/Prague",
      availability: { mon: ["morning", "day"], tue: ["day"] },
      priceText: "Выезд 500 CZK",
    },
  });

  const thread = await prisma.specialistThread.create({
    data: {
      specialistUserId: pro.id,
      customerUserId: customer.id,
      messages: {
        create: [
          { side: "CUSTOMER", authorUserId: customer.id, body: "Здравствуйте, течёт стояк под раковиной." },
          { side: "SPECIALIST", authorUserId: pro.id, body: "Пришлите фото счётчика и подводки." },
        ],
      },
    },
    select: { id: true },
  });

  console.log(
    JSON.stringify(
      {
        tag: TAG,
        password: PASSWORD,
        threadId: thread.id,
        pro: { id: pro.id, username: `${TAG}_pro`, session: pro.token },
        customer: { id: customer.id, username: `${TAG}_cust`, session: customer.token },
        stranger: { id: stranger.id, username: `${TAG}_other`, session: stranger.token },
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
