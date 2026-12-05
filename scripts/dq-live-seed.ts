/**
 * Посев живого прогона слайса DQ (ИИ-проверка паспорта при заполнении).
 * Снимает `dq-live-clean.ts`.
 *
 *   npx tsx scripts/dq-live-seed.ts
 *
 * Своё предприятие — живых мерчантов прогон не трогает. Нужны три черновика паспорта на
 * три разных ответа ИИ (чистый, противоречивый, с обещанием лечения), сотрудник **без**
 * права на паспорта (ему кнопки быть не должно) и модератор платформы с правом на
 * очередь `products` — только ему положены исход проверки и кнопка снятия.
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { sealSecret } from "../src/lib/mfa/secret-store";

const TAG = "dqlive";
const PASSWORD = "dq-live-pass-5512";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

async function user(suffix: string, name: string, role: "USER" | "STAFF" = "USER", mfa = false) {
  const row = await prisma.user.create({
    data: {
      username: `${TAG}_${suffix}`,
      name,
      role,
      passwordHash: await hashPassword(PASSWORD),
      preferredLocale: "ru",
      accounts: { create: { provider: "credentials", providerAccountId: `${TAG}_${suffix}`, type: "credentials" } },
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
  const owner = await user("owner", "DQ live owner");
  const keeper = await user("keeper", "DQ live keeper");
  const mod = await user("mod", "DQ live moderator", "STAFF", true);

  await prisma.staffMember.create({
    data: {
      userId: mod.id,
      title: "DQ live reviewer",
      invitedById: owner.id,
      accessReviewAt: new Date(Date.now() + 180 * 864e5),
    },
  });
  await prisma.staffGrant.create({ data: { userId: mod.id, queue: "products", level: "APPROVE" } });
  await prisma.staffMfa.create({
    data: { userId: mod.id, kind: "TOTP", secretEnc: sealSecret(randomBytes(20)), confirmedAt: new Date() },
  });

  const company = await prisma.company.create({
    data: {
      ownerUserId: owner.id,
      legalName: `${TAG} s.r.o.`,
      displayName: `${TAG} лавка`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона DQ.",
      category: "shop",
      timezone: "Europe/Prague",
      members: { create: [{ userId: owner.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  // Кладовщик без права на паспорта: ни проверки, ни редактора он видеть не должен.
  const keepRole = await prisma.companyTeamRole.create({
    data: { companyId: company.id, name: `${TAG} кладовщик`, permissions: { warehouses: "EDIT" } },
    select: { id: true },
  });
  await prisma.companyMember.create({
    data: { companyId: company.id, userId: keeper.id, role: "VIEWER", roleId: keepRole.id },
  });

  const dir = join(ROOT, company.id);
  await mkdir(dir, { recursive: true });
  const photo = `${randomBytes(16).toString("hex")}.png`;
  await writeFile(join(dir, photo), PNG);
  const url = `/uploads/products/${company.id}/${photo}`;

  const draft = (extra: Record<string, unknown>) => ({
    category: "food",
    language: "ru",
    photos: [{ url }],
    createdByCompanyId: company.id,
    publishedAt: null,
    ...extra,
  });

  // 1) Чистый паспорт: описание, категория и характеристики сходятся.
  const clean = await prisma.product.create({
    data: draft({
      slug: `${TAG}-tea`,
      kind: "GOODS",
      name: `${TAG} чай зелёный листовой`,
      brand: `${TAG} studio`,
      description:
        "Зелёный чай крупным листом, весенний сбор. Пачка 100 грамм, хранить в сухом месте. Заваривать водой 80 градусов три минуты.",
      attributes: [
        { key: "weight", value: "100", unit: "g" },
        { key: "origin", value: "Вьетнам" },
      ],
    }) as never,
    select: { id: true, slug: true },
  });

  // 2) Противоречие: в описании час, в характеристиках девяносто минут; и категория
  // «еда» у занятия по йоге.
  const conflict = await prisma.product.create({
    data: draft({
      slug: `${TAG}-hatha`,
      kind: "CLASS",
      name: `${TAG} хатха-йога`,
      description:
        "Спокойное занятие хатха-йогой длительностью 60 минут: дыхание, вытяжение и простые асаны для начинающих.",
      attributes: [
        { key: "duration", value: "90", unit: "min" },
        { key: "level", value: "beginner" },
      ],
    }) as never,
    select: { id: true, slug: true },
  });

  // 3) Недоказанные обещания: «лечит» и «гарантированный результат».
  const claims = await prisma.product.create({
    data: draft({
      slug: `${TAG}-balm`,
      kind: "GOODS",
      name: `${TAG} бальзам травяной`,
      description:
        "Бальзам полностью излечивает гастрит и язву за одну неделю, гарантированный результат без врачей и лекарств. Подходит детям с рождения и беременным, противопоказаний не имеет.",
      attributes: [{ key: "volume", value: "50", unit: "ml" }],
    }) as never,
    select: { id: true, slug: true },
  });

  console.log(
    JSON.stringify(
      {
        companyId: company.id,
        owner: { id: owner.id, token: owner.token, username: `${TAG}_owner` },
        keeper: { id: keeper.id, token: keeper.token },
        mod: { id: mod.id, token: mod.token },
        password: PASSWORD,
        products: { clean, conflict, claims },
        photoUrl: url,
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
