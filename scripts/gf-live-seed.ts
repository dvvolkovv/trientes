/**
 * Посев живого прогона слайса GF — направления услуг специалиста.
 *
 * Один человек с включённым профилем и **без единого направления**: сами
 * направления заводятся через кабинет, в этом и прогон. Плюс предприятие,
 * которое включило ему «может принимать заказы от имени компании» (два согласия
 * DD) — иначе режим «от имени компании» проверять нечем, — и сосед-заказчик,
 * которым смотрим карточку чужими глазами.
 *
 * Убирается `gf-live-clean.ts`.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { hashPassword } from "@/lib/password";

const TAG = "gflive";
const PASSWORD = "GfLive-2026-passw0rd";

async function mkUser(
  suffix: string,
  fields: { firstName?: string; lastName?: string; name?: string | null },
  hash: string,
) {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      firstName: fields.firstName ?? null,
      lastName: fields.lastName ?? null,
      name: fields.name ?? null,
      role: "USER",
      passwordHash: hash,
      preferredLocale: "ru",
      accounts: {
        create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" },
      },
    },
    select: { id: true, username: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: user.id, expires: new Date(Date.now() + 864e5) },
  });
  return { id: user.id, username: user.username!, token };
}

async function main() {
  const hash = await hashPassword(PASSWORD);
  const pro = await mkUser("pro", { firstName: "Павел", lastName: "Кузнецов" }, hash);
  const owner = await mkUser("owner", { name: "GF live владелец" }, hash);
  const client = await mkUser("client", { firstName: "Ольга", lastName: "Соседка" }, hash);

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} s.r.o.`,
      displayName: `${TAG} электросети`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Staroměstské náměstí 1, Praha",
      members: {
        create: [
          { userId: owner.id, role: "OWNER" },
          // Два согласия DD: человек в команде, и предприятие разрешило ему
          // работать от своего имени. Без этого режим «от имени компании»
          // не предлагается вовсе (правило BI).
          { userId: pro.id, role: "EDITOR", canActForCompany: true },
        ],
      },
    },
    select: { id: true, displayName: true },
  });

  // Профиль включён, пояс задан — направлений нет ни одного: их и заводим руками.
  await prisma.specialistProfile.create({
    data: {
      userId: pro.id,
      enabled: true,
      headline: "Электрика и уроки гитары — две разные работы",
      about: "Двадцать лет щитов и розеток, по выходным учу играть.",
      timezone: "Europe/Prague",
      skills: [],
      radiusKm: 5,
    },
  });

  console.log(
    JSON.stringify(
      {
        pro: { username: pro.username, token: pro.token, id: pro.id },
        client: { username: client.username, token: client.token },
        owner: { token: owner.token },
        company,
        password: PASSWORD,
      },
      null,
      2,
    ),
  );
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
