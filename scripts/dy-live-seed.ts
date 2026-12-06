/**
 * Посев живого прогона слайса DY (три вида услуги в одном паспорте). Снимает `dy-live-clean.ts`.
 *
 *   npx tsx scripts/dy-live-seed.ts
 *
 * Своё предприятие — живых мерчантов прогон не трогает. Нужны: **владелец платформы**
 * (справочник ведёт только он), продавец с залистованным предприятием (он заводит
 * паспорт занятия через мастер и форму) и сотрудник без прав владельца — чтобы
 * проверить, что экран справочника ему не отдаётся.
 */
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { prisma } from "../src/lib/prisma";
import { hashPassword } from "../src/lib/password";
import { sealSecret } from "../src/lib/mfa/secret-store";

const TAG = "dylive";
const PASSWORD = "dy-live-pass-4412";
const ROOT = process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

async function user(suffix: string, name: string, role: "USER" | "STAFF" | "OWNER" = "USER", mfa = false) {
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
    data: { sessionToken: token, userId: row.id, expires: new Date(Date.now() + 864e5), mfaAt: mfa ? new Date() : null },
  });
  if (mfa) {
    await prisma.staffMfa.create({
      data: { userId: row.id, kind: "TOTP", secretEnc: sealSecret(randomBytes(20)), confirmedAt: new Date() },
    });
  }
  return { id: row.id, token };
}

async function main() {
  // Владельцу платформы второй фактор обязателен (слайс BA), иначе любой экран админки
  // уводит на его заведение — это ловило прогон CI.
  const owner = await user("owner", "DY live owner", "OWNER", true);
  const seller = await user("seller", "DY live seller");
  const staff = await user("staff", "DY live staff", "STAFF", true);

  await prisma.staffMember.create({
    data: {
      userId: staff.id,
      title: "DY live reviewer",
      invitedById: owner.id,
      accessReviewAt: new Date(Date.now() + 180 * 864e5),
    },
  });
  await prisma.staffGrant.create({ data: { userId: staff.id, queue: "products", level: "APPROVE" } });

  const studio = await prisma.company.create({
    data: {
      ownerUserId: seller.id,
      legalName: `${TAG} studio s.r.o.`,
      displayName: `${TAG} студия`,
      status: "APPROVED",
      countryCode: "CZ",
      country: "Czechia",
      city: "Prague",
      address: "Dlouhá 14, 11000 Prague, Czechia",
      description: "Временное предприятие живого прогона DY.",
      category: "wellness",
      timezone: "Europe/Prague",
      members: { create: [{ userId: seller.id, role: "OWNER" }] },
    },
    select: { id: true },
  });

  const point = await prisma.companyPoint.create({
    data: {
      companyId: studio.id,
      type: "SALES_OFFICE",
      name: `${TAG} зал`,
      status: "APPROVED",
      countryCode: "CZ",
      city: "Prague",
      address: "Dlouhá 14",
      lat: 50.0885,
      lon: 14.4245,
      timezone: "Europe/Prague",
    },
    select: { id: true },
  });

  const dir = join(ROOT, studio.id);
  await mkdir(dir, { recursive: true });
  const photo = `${randomBytes(16).toString("hex")}.png`;
  await writeFile(join(dir, photo), PNG);
  const url = `/uploads/products/${studio.id}/${photo}`;

  console.log(
    JSON.stringify(
      {
        password: PASSWORD,
        owner: { id: owner.id, session: owner.token },
        seller: { id: seller.id, session: seller.token },
        staff: { id: staff.id, session: staff.token },
        studio: studio.id,
        point: point.id,
        photoUrl: url,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
