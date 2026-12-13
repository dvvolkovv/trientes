/**
 * Посев живого прогона слайса GD (личный профиль, видимость, публичная страница).
 * Снимает `gd-live-clean.ts`.
 *
 *   npx tsx scripts/gd-live-seed.ts
 *
 * Четверо: хозяин профиля, сотрудник **его же** предприятия (уровень «компании»),
 * сотрудник чужого предприятия и гость без учётной записи — каждый должен увидеть
 * ровно своё.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "gdlive";
const PASSWORD = "gd-live-pass-4412";

async function mkUser(suffix: string, name: string, hash: string, extra: Record<string, unknown> = {}) {
  const user = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      role: "USER",
      passwordHash: hash,
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
      ...extra,
    },
    select: { id: true, username: true },
  });
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId: user.id, expires: new Date(Date.now() + 864e5) },
  });
  return { id: user.id, username: user.username!, token };
}

async function mkCompany(ownerId: string, name: string) {
  return prisma.company.create({
    data: {
      ownerUserId: ownerId,
      displayName: name,
      legalName: name,
      countryCode: "CZ",
      city: "Praha",
      status: "APPROVED",
      members: { create: { userId: ownerId, role: "OWNER" } },
    },
    select: { id: true },
  });
}

async function main() {
  const hash = await hashPassword(PASSWORD);
  const owner = await mkUser("anna", "GD live Анна", hash, {
    firstName: "Анна",
    lastName: "Петрова",
    email: `${TAG}_anna@example.org`,
    phone: "+420 777 000 111",
  });
  const mate = await mkUser("mate", "GD live коллега", hash);
  const outsider = await mkUser("other", "GD live посторонний", hash);

  const shared = await mkCompany(owner.id, "GD live студия");
  await prisma.companyMember.create({ data: { companyId: shared.id, userId: mate.id, role: "EDITOR" } });
  const foreign = await mkCompany(outsider.id, "GD live чужая фирма");

  await prisma.personProfile.create({
    data: {
      userId: owner.id,
      bio: "Электрик, двадцать лет в деле. Щиты, освещение, умный дом.",
      city: "Прага",
      countryCode: "CZ",
      languages: ["ru", "cs", "en"],
      socials: [{ url: "https://t.me/gdlive" }],
      skills: ["Электрика", "Щиты", "Освещение"],
      experience: [
        { title: "Электрик", org: "ČEZ", from: "2015", to: "2020", note: "Промышленные щиты." },
      ],
      education: [{ title: "Электротехника", org: "ČVUT", from: "2009", to: "2014", note: "" }],
      certificates: [{ title: "Лицензия ČNB", org: "ČNB", from: "2021", to: "", note: "" }],
      portfolioUrl: "https://example.org/gdlive",
      // Три разных уровня разом: публичное, «компании» и закрытое.
      visibility: {
        bio: "PUBLIC",
        skills: "PUBLIC",
        name: "PUBLIC",
        city: "COMPANIES",
        experience: "COMPANIES",
        phone: "PRIVATE",
        email: "PRIVATE",
      },
    },
  });

  console.log(JSON.stringify({ owner, mate, outsider, shared: shared.id, foreign: foreign.id }, null, 2));
}

main().finally(() => prisma.$disconnect());
