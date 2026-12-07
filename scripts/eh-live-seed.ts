/**
 * Посев живого прогона слайса EH (запрещённые и ограниченные группы, ТЗ WPP 12.4):
 * продавец с залистованным предприятием **без лицензии**, опубликованный паспорт с
 * предложением, черновик и модератор очереди `products`.
 *
 * Уборка — `scripts/eh-live-clean.ts`. Живые записи не трогаем: прогон идёт на своём.
 */
import { prisma } from "../src/lib/prisma";
import { randomBytes } from "node:crypto";

const TAG = "ehlive";

async function session(userId: string, mfa = false) {
  const token = randomBytes(32).toString("hex");
  await prisma.session.create({
    data: {
      sessionToken: token,
      userId,
      expires: new Date(Date.now() + 864e5),
      // Сотруднику платформы второй фактор обязателен (слайс BA): без штампа любая
      // страница админки увела бы его на заведение фактора.
      mfaAt: mfa ? new Date() : null,
    },
  });
  return token;
}

async function main() {
  const seller = await prisma.user.create({
    data: { username: `${TAG}_seller`, name: "EH продавец", preferredLocale: "ru", role: "USER" },
  });
  const buyer = await prisma.user.create({
    data: { username: `${TAG}_buyer`, name: "EH покупатель", preferredLocale: "ru", role: "USER" },
  });
  const mod = await prisma.user.create({
    data: { username: `${TAG}_mod`, name: "EH модератор", preferredLocale: "ru", role: "STAFF" },
  });
  await prisma.staffMember.create({
    data: {
      userId: mod.id,
      title: "EH live",
      duties: "products",
      accessReviewAt: new Date(Date.now() + 180 * 864e5),
    },
  });
  await prisma.staffGrant.create({ data: { userId: mod.id, queue: "products", level: "APPROVE" } });
  // Экран надзора над предприятием охраняет **другая** очередь (`companies`, слайс AR):
  // счёт нарушений живёт там, и без этого права прогон упирался бы в 404.
  await prisma.staffGrant.create({ data: { userId: mod.id, queue: "companies", level: "VIEW" } });
  // Заведённый фактор (слайс BA/BT): без строки `StaffMfa` админка уводит сотрудника на
  // её заведение, и ни одна страница очереди не откроется.
  await prisma.staffMfa.create({
    data: { userId: mod.id, secretEnc: "live-run-stub", confirmedAt: new Date() },
  });

  const co = await prisma.company.create({
    data: {
      ownerUserId: seller.id,
      legalName: `${TAG} shop s.r.o.`,
      displayName: `${TAG} лавка`,
      country: "CZ",
      countryCode: "CZ",
      city: "Praha",
      status: "APPROVED",
      timezone: "Europe/Prague",
      members: { create: { userId: seller.id, role: "OWNER" } },
    },
  });

  const live = await prisma.product.create({
    data: {
      slug: `${TAG}-wine`,
      name: `${TAG} вино`,
      kind: "GOODS",
      category: "drinks",
      language: "ru",
      description:
        "Вино сухое. Текст набран ради живого прогона групп ограничений и будет убран вместе с записью.",
      photos: [{ url: `/uploads/products/${co.id}/ehlivewine.jpg` }] as never,
      createdByCompanyId: co.id,
      ownerCompanyId: co.id,
      publishedAt: new Date(),
      publishedById: seller.id,
      publishConsentVersion: "wpp-1",
    },
  });
  await prisma.productOffer.create({
    data: { companyId: co.id, productId: live.id, price: 12.5, currency: "EUR", unit: "pcs" },
  });

  const draft = await prisma.product.create({
    data: {
      slug: `${TAG}-draft`,
      name: `${TAG} черновик`,
      kind: "GOODS",
      category: "other",
      language: "ru",
      description: "Черновик ради прогона калитки публикации.",
      photos: [{ url: `/uploads/products/${co.id}/ehlivedraft.jpg` }] as never,
      createdByCompanyId: co.id,
    },
  });

  console.log(
    JSON.stringify(
      {
        companyId: co.id,
        liveProductId: live.id,
        liveSlug: live.slug,
        draftProductId: draft.id,
        draftSlug: draft.slug,
        seller: { username: seller.username, token: await session(seller.id) },
        buyer: { username: buyer.username, token: await session(buyer.id) },
        mod: { username: mod.username, token: await session(mod.id, true) },
      },
      null,
      2,
    ),
  );
}

main().finally(() => prisma.$disconnect());
