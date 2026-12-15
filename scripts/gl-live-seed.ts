/**
 * Посев живого прогона слайса GL (картинки товара с ИИ).
 *
 * Заводит продавца с залистованным предприятием и паспорт **без единого кадра**: именно
 * так проверяется «Создать картинку» (у паспорта с восемью кадрами свободного места
 * нет). Второй человек — кладовщик со своей ролью **без** права на паспорта: у него
 * студии быть не должно вовсе, а приватный черновик он читать не вправе.
 *
 * Уборка — `scripts/gl-live-clean.ts` (она же сносит черновики и сохранённые кадры).
 */
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";

const TAG = "gllive";

async function user(tag: string, first: string, last: string, pass: string) {
  return prisma.user.create({
    data: {
      username: `${TAG}_${tag}`,
      email: `${TAG}_${tag}@example.invalid`,
      firstName: first,
      lastName: last,
      passwordHash: pass,
      preferredLocale: "ru",
      emailVerified: new Date(),
      notifyTelegram: false,
      notifyEmail: false,
    },
    select: { id: true, username: true },
  });
}

async function session(userId: string, tag: string) {
  const row = await prisma.session.create({
    data: {
      userId,
      sessionToken: `${TAG}-${tag}-${Math.random().toString(36).slice(2)}`,
      expires: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
    select: { sessionToken: true },
  });
  return row.sessionToken;
}

async function main() {
  const pass = await hashPassword("gl-live-pass-2026");
  const owner = await user("owner", "Глеб", "Лавкин", pass);
  const keeper = await user("keeper", "Клава", "Складова", pass);

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} лавка s.r.o.`,
      displayName: `${TAG} лавка`,
      countryCode: "CZ",
      city: "Praha",
      status: "APPROVED",
      returnDays: 14,
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
    select: { id: true, displayName: true },
  });

  // Кладовщик: своя роль только на склады (правило BE «нет строки — раздела не видно»).
  const keeperRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: `${TAG} кладовщик`, permissions: { warehouses: "EDIT" } },
    select: { id: true },
  });
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: keeper.id, role: "VIEWER", roleId: keeperRole.id },
  });

  // Черновик: кадров нет вовсе, значит доступно «Создать картинку», а публикация
  // честно ждёт первого кадра (L1 — правило DG).
  const jam = await prisma.product.create({
    data: {
      slug: `${TAG}-jam`,
      name: `${TAG} варенье малиновое`,
      kind: "GOODS",
      category: "food",
      language: "ru",
      description:
        "Домашнее малиновое варенье в стеклянной банке 450 мл, сварено на меду, без консервантов и красителей. ",
      photos: [],
      createdByCompanyId: company.id,
      ownerCompanyId: company.id,
    },
    select: { id: true, slug: true },
  });

  const out = {
    companyId: company.id,
    productId: jam.id,
    productSlug: jam.slug,
    ownerSession: await session(owner.id, "owner"),
    keeperSession: await session(keeper.id, "keeper"),
    formUrl: `https://trientes.org/ru/cabinet/companies/${company.id}/products/${jam.id}`,
    publicUrl: `https://trientes.org/ru/product/${jam.slug}`,
  };
  console.log(JSON.stringify(out, null, 2));
}

main().finally(() => prisma.$disconnect());
