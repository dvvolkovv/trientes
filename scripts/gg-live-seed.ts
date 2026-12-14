/**
 * Посев живого прогона слайса GG — видимость для компаний и предложения.
 *
 * Люди: специалист с профилем, направлением и заполненным резюме (переключатель
 * **выключен** — его и включаем руками, в этом прогон); владелец предприятия;
 * кадровик с правом `hiring: EDIT`; кладовщик без этого права; человек чужой
 * фирмы (им проверяем, что уровень «компании» ему не открывается).
 *
 * Убирается `gg-live-clean.ts`.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { hashPassword } from "@/lib/password";

const TAG = "gglive";
const PASSWORD = "GgLive-2026-passw0rd";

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
      phone: "+420 777 000 111",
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
  const owner = await mkUser("owner", { name: "GG live владелец" }, hash);
  const hr = await mkUser("hr", { firstName: "Ирина", lastName: "Кадрова" }, hash);
  const keeper = await mkUser("keeper", { firstName: "Семён", lastName: "Кладовщик" }, hash);
  const stranger = await mkUser("stranger", { name: "GG live чужая фирма" }, hash);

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
      teamRoles: {
        create: [
          { name: "Кадровик", permissions: { hiring: "EDIT", tasks: "VIEW" } },
          { name: "Кладовщик", permissions: { warehouses: "EDIT", products: "VIEW" } },
        ],
      },
    },
    select: { id: true, displayName: true, teamRoles: { select: { id: true, name: true } } },
  });
  const hrRole = company.teamRoles.find((r) => r.name === "Кадровик")!;
  const keeperRole = company.teamRoles.find((r) => r.name === "Кладовщик")!;
  await prisma.companyMember.createMany({
    data: [
      { companyId: company.id, userId: owner.id, role: "OWNER" },
      { companyId: company.id, userId: hr.id, role: "VIEWER", roleId: hrRole.id },
      { companyId: company.id, userId: keeper.id, role: "VIEWER", roleId: keeperRole.id },
    ],
  });

  // Чужая фирма: её сотрудник носит `hiring`, но специалист ей не открыт, пока
  // переключатель выключен, — и это первая проверка прогона.
  const other = await prisma.company.create({
    data: {
      ownerUserId: stranger.id,
      legalName: `${TAG} other s.r.o.`,
      displayName: `${TAG} чужая фирма`,
      status: "APPROVED",
      countryCode: "AT",
      country: "Austria",
      city: "Vienna",
      members: { create: [{ userId: stranger.id, role: "OWNER" }] },
    },
    select: { id: true, displayName: true },
  });

  await prisma.specialistProfile.create({
    data: {
      userId: pro.id,
      enabled: true,
      headline: "Электрика щитов и подводок",
      about: "Двадцать лет щитов и розеток.",
      timezone: "Europe/Prague",
      skills: [],
      radiusKm: 5,
      // Переключатель выключен нарочно: его включение и есть первый шаг прогона.
      openToOffers: false,
    },
  });

  const service = await prisma.specialistService.create({
    data: {
      userId: pro.id,
      skill: "electrician",
      title: "Электрика квартир и щитов",
      about: "Замена щита, розетки, подводка.",
      priceText: "от 45 € · выезд 15 €",
      onsite: true,
      zoneLat: 50.0874,
      zoneLon: 14.4213,
      zoneLabel: "Староместская площадь",
      radiusKm: 8,
      availability: {
        mon: [false, true, true],
        tue: [false, true, true],
        wed: [false, true, true],
        thu: [false, true, true],
        fri: [false, true, true],
        sat: [false, false, false],
        sun: [false, false, false],
      } as never,
      status: "ACTIVE",
      asSelf: true,
      companyIds: [],
    },
    select: { id: true, title: true },
  });

  // Резюме: его-то и отправляют предприятию. Город и телефон — на уровне
  // «компании», опыт публично: так видно, что уровень действительно работает.
  await prisma.personProfile.create({
    data: {
      userId: pro.id,
      bio: "Электрик с 2006 года, щиты и подводки.",
      city: "Прага",
      countryCode: "CZ",
      languages: ["ru", "cs"],
      skills: ["Щиты", "Подводка воды", "Тёплый пол"],
      experience: [
        {
          title: "Электрик",
          org: "Stavby Praha",
          from: "2014",
          to: "2026",
          note: "Щиты и подводки в новостройках.",
        },
      ] as never,
      education: [
        { title: "Техникум", org: "СПТУ 12", from: "2002", to: "2006", note: "" },
      ] as never,
      certificates: [] as never,
      visibility: {
        name: "PUBLIC",
        bio: "PUBLIC",
        experience: "PUBLIC",
        education: "COMPANIES",
        skills: "PUBLIC",
        city: "COMPANIES",
        phone: "COMPANIES",
      } as never,
    },
  });

  console.log(
    JSON.stringify(
      {
        pro: { username: pro.username, token: pro.token, id: pro.id },
        owner: { token: owner.token },
        hr: { username: hr.username, token: hr.token },
        keeper: { username: keeper.username, token: keeper.token },
        stranger: { username: stranger.username, token: stranger.token },
        company,
        other,
        service,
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
