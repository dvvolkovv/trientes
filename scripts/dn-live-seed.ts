/**
 * Посев живого прогона слайса DN (мини-паспорт частного лица). Снимает `dn-live-clean.ts`.
 *
 *   npx tsx scripts/dn-live-seed.ts
 *
 * Нужны: продавец-частник (он проходит мастер), сосед-покупатель (он пишет продавцу),
 * посторонний (ему чужое объявление не правится), модератор платформы с правом на
 * очередь `products` (ему и только ему положена кнопка снятия) и **предприятие** со
 * вторым человеком — чтобы проверить перенос объявления в полный паспорт (ТЗ 20.4).
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { sealSecret } from "../src/lib/mfa/secret-store";

const TAG = "dnlive";
const PASSWORD = "dn-live-pass-4417";

async function user(suffix: string, name: string, role: "USER" | "STAFF" = "USER", mfa = false) {
  const row = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      role,
      passwordHash: await hashPassword(PASSWORD),
      preferredLocale: "ru",
      accounts: {
        create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" },
      },
    },
    select: { id: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: {
      sessionToken: token,
      userId: row.id,
      expires: new Date(Date.now() + 864e5),
      // Сотруднику платформы второй фактор обязателен (BA): без штампа любая страница
      // админки уводит на его заведение (находка CI).
      mfaAt: mfa ? new Date() : null,
    },
  });
  return { id: row.id, token };
}

async function main() {
  const seller = await user("seller", "Анна Петрова");
  const buyer = await user("buyer", "Иван Соседов");
  const stranger = await user("stranger", "DN live stranger");
  const mod = await user("mod", "DN live moderator", "STAFF", true);

  await prisma.staffMember.create({
    data: {
      userId: mod.id,
      title: "DN live reviewer",
      invitedById: seller.id,
      accessReviewAt: new Date(Date.now() + 180 * 864e5),
    },
  });
  await prisma.staffGrant.create({ data: { userId: mod.id, queue: "products", level: "APPROVE" } });
  await prisma.staffMfa.create({
    data: {
      userId: mod.id,
      kind: "TOTP",
      secretEnc: sealSecret(randomBytes(20)),
      confirmedAt: new Date(),
    },
  });

  // Предприятие продавца — цель переноса (ТЗ 20.4). Залистованное и не снятое надзором:
  // перенос зовёт ту же калитку, которой правится паспорт (BC/BE).
  const company = await prisma.company.create({
    data: {
      ownerUserId: seller.id,
      legalName: `${TAG} s.r.o.`,
      displayName: `${TAG} лавка`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона DN.",
      category: "shop",
      timezone: "Europe/Prague",
      members: { create: [{ userId: seller.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        seller: { username: `${TAG}_seller`, token: seller.token },
        buyer: { username: `${TAG}_buyer`, token: buyer.token },
        stranger: { username: `${TAG}_stranger`, token: stranger.token },
        mod: { username: `${TAG}_mod`, token: mod.token },
        companyId: company.id,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
