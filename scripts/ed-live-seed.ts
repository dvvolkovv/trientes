/**
 * Посев живого прогона слайса ED (участники паспорта): хозяин паспорта с предприятием,
 * приглашаемый с годным предприятием, человек без годного предприятия и два паспорта —
 * опубликованный с хозяином и черновик.
 *
 * Уборка — `scripts/ed-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "edlive";

async function session(userId: string) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: { sessionToken: token, userId, expires: new Date(Date.now() + 864e5) },
  });
  return token;
}

async function main() {
  const owner = await prisma.user.create({
    data: { username: `${TAG}_owner`, name: "ED owner", preferredLocale: "ru", role: "USER" },
  });
  const agency = await prisma.user.create({
    data: { username: `${TAG}_agency`, name: "ED агентство", preferredLocale: "ru", role: "USER" },
  });
  const loner = await prisma.user.create({
    data: { username: `${TAG}_loner`, name: "ED без предприятия", preferredLocale: "ru", role: "USER" },
  });

  const brandCo = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} brand s.r.o.`,
      displayName: `${TAG} производитель`,
      country: "CZ",
      city: "Praha",
      status: "APPROVED",
      timezone: "Europe/Prague",
      members: { create: { userId: owner.id, role: "OWNER" } },
    },
  });
  const agencyCo = await prisma.company.create({
    data: {
      ownerUserId: agency.id,
      legalName: `${TAG} agency s.r.o.`,
      displayName: `${TAG} контент-агентство`,
      country: "CZ",
      city: "Brno",
      status: "APPROVED",
      timezone: "Europe/Prague",
      members: { create: { userId: agency.id, role: "OWNER" } },
    },
  });
  // Негодное предприятие: подано, но не прошло модерацию — проверяем честный отказ.
  const pendingCo = await prisma.company.create({
    data: {
      ownerUserId: loner.id,
      legalName: `${TAG} pending s.r.o.`,
      displayName: `${TAG} на модерации`,
      country: "CZ",
      city: "Plzeň",
      status: "PENDING",
      members: { create: { userId: loner.id, role: "OWNER" } },
    },
  });

  const live = await prisma.product.create({
    data: {
      slug: `${TAG}-tea`,
      name: `${TAG} чай зелёный листовой`,
      brand: "ED Tea",
      category: "food",
      language: "ru",
      kind: "GOODS",
      description:
        "Зелёный чай крупнолистовой, собран весной, высушен по традиционной технологии без добавок и ароматизаторов. Хранить в сухом месте.",
      // Адрес должен быть ровно «нашим» видом: `/uploads/products/<companyId>/<имя>.<ext>`,
      // и имя файла — без дефисов (`isOwnMediaUrl`). Иначе любая правка паспорта
      // отвергается `bad_media_url` — поймано живым прогоном ED.
      photos: [{ url: `/uploads/products/${brandCo.id}/edlivetea.jpg` }],
      createdByCompanyId: brandCo.id,
      ownerCompanyId: brandCo.id,
      publishedAt: new Date(),
      publishConsentVersion: "wpp-1",
    },
  });

  const draft = await prisma.product.create({
    data: {
      slug: `${TAG}-draft-cup`,
      name: `${TAG} кружка керамическая`,
      category: "home",
      language: "ru",
      kind: "GOODS",
      description: "Кружка ручной работы, объём 350 мл.",
      createdByCompanyId: brandCo.id,
    },
  });

  const tokens = {
    owner: await session(owner.id),
    agency: await session(agency.id),
    loner: await session(loner.id),
  };

  console.log(
    JSON.stringify(
      {
        users: { owner: owner.username, agency: agency.username, loner: loner.username },
        companies: { brand: brandCo.id, agency: agencyCo.id, pending: pendingCo.id },
        products: { live: { id: live.id, slug: live.slug }, draft: { id: draft.id, slug: draft.slug } },
        tokens,
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
