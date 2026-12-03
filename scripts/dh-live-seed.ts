/**
 * Посев живого прогона слайса DH (черновик паспорта и публикация в облако Trientes).
 * Снимает `dh-live-clean.ts`.
 *
 *   npx tsx scripts/dh-live-seed.ts
 *
 * Своё предприятие — живых мерчантов прогон не трогает. Нужны разом: черновик, годный к
 * публикации; черновик без кадра (публиковать нельзя); уже опубликованный паспорт с
 * похожим именем (проверка дублей) и **второе предприятие**, чтобы видеть, что чужой
 * черновик ему не виден и не правится.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "dhlive";
const PASSWORD = "dh-live-pass-4412";

async function user(suffix: string, name: string) {
  const hash = await hashPassword(PASSWORD);
  const row = await prisma.user.create({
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
  await prisma.session.create({ data: { sessionToken: token, userId: row.id, expires: new Date(Date.now() + 864e5) } });
  return { id: row.id, token };
}

async function main() {
  const owner = await user("owner", "DH live owner");
  const second = await user("second", "DH live second owner");
  const rival = await user("rival", "DH live rival");

  const mine = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} s.r.o.`,
      displayName: `${TAG} studio`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона DH.",
      category: "wellness",
      timezone: "Europe/Prague",
      // Второй владелец нужен, чтобы увидеть: подписавшему уведомление не уходит, а
      // остальным владельцам — уходит (правило BF/BQ).
      members: { create: [{ userId: owner.id, role: "OWNER" }, { userId: second.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  const theirs = await prisma.company.create({
    data: {
      ownerUserId: rival.id,
      legalName: `${TAG} rival s.r.o.`,
      displayName: `${TAG} rival`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Brno",
      address: "Masarykova 2, 60200 Brno, Czechia",
      description: "Второе временное предприятие живого прогона DH.",
      category: "shop",
      timezone: "Europe/Prague",
      members: { create: [{ userId: rival.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  // Черновик, годный к публикации: имя, категория и кадр есть.
  const draft = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      kind: "GOODS",
      name: `${TAG} зелёный чай`,
      category: "drinks",
      language: "ru",
      description: "Листовой зелёный чай, развес.",
      photos: [{ url: "/uploads/products/dhlive/seed1.png" }],
      createdByCompanyId: mine.id,
    },
    select: { id: true, slug: true },
  });

  // Черновик без кадра: публиковать нельзя, и экран обязан назвать, чего не хватает.
  const bare = await prisma.product.create({
    data: {
      slug: `${TAG}-bare`,
      kind: "GOODS",
      name: `${TAG} чайник`,
      category: "home",
      language: "ru",
      description: "Чайник.",
      createdByCompanyId: mine.id,
    },
    select: { id: true, slug: true },
  });

  // Уже опубликованный паспорт с похожим именем — на нём проверяется и совет о дубле, и
  // уведомления стюарду (у него есть хозяин).
  const live = await prisma.product.create({
    data: {
      slug: `${TAG}-tea-leaf`,
      kind: "GOODS",
      name: `${TAG} чай зелёный листовой`,
      category: "drinks",
      language: "ru",
      description:
        "Листовой зелёный чай одного сбора: лист скручен вручную, настой светлый, горчит при кипятке. " +
        "Заваривать водой восемьдесят градусов, три минуты, до трёх проливов.",
      photos: [{ url: "/uploads/products/dhlive/seed2.png" }],
      createdByCompanyId: mine.id,
      ownerCompanyId: mine.id,
      publishedAt: new Date(),
      publishedById: owner.id,
      publishConsentVersion: "wpp-1",
    },
    select: { id: true, slug: true },
  });

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        owner: { id: owner.id, token: owner.token },
        second: { id: second.id, token: second.token },
        rival: { id: rival.id, token: rival.token },
        mine: mine.id,
        theirs: theirs.id,
        draft,
        bare,
        live,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
