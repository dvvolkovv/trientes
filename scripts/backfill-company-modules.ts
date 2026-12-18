/**
 * Перенос живых предприятий на модули (слайс GS, ТЗ «Данные: для уже существующих компаний
 * модули включаются по тому, что у них уже есть, чтобы ничего не пропало»).
 *
 * Виды деятельности проставляются **фактами**, а не умолчанием: это те же значения на новом
 * месте (прецедент переезда GF), а не придуманный факт. У кого фактов нет вовсе — список
 * остаётся пустым, и кабинет у такого предприятия не меняется (fail-open).
 *
 *   npx tsx scripts/backfill-company-modules.ts [--dump]
 */
import { prisma } from "../src/lib/prisma";
import type { BusinessActivity } from "../src/lib/modules/registry";

async function activitiesOf(companyId: string): Promise<BusinessActivity[]> {
  // Тип позиции, а не единица измерения: единица «place» у занятия служебная, и по ней
  // занятие ушло бы в «услуги» (поймано сухим прогоном на живой Sangita). Тип — та самая
  // ось, которой реестр DG различает товар, услугу, занятие и абонемент.
  const [offers, movements, slots, passes, ownedPassports] = await Promise.all([
    prisma.productOffer.findMany({
      where: { companyId },
      select: { product: { select: { kind: true } } },
    }),
    // Склад сам по себе торговлей не является: его заводят и «на всякий случай» (живая
    // Sangita — склад есть, товара нет). Факт торговли — движение.
    prisma.stockMovement.count({ where: { companyId } }),
    prisma.classSlot.count({ where: { companyId } }),
    prisma.pass.count({ where: { companyId } }),
    prisma.product.count({ where: { ownerCompanyId: companyId } }),
  ]);

  const kinds = new Set(offers.map((o) => o.product.kind));
  const out = new Set<BusinessActivity>();
  if (kinds.has("GOODS") || kinds.has("DIGITAL") || movements > 0) out.add("goods");
  if (kinds.has("CLASS") || kinds.has("PASS") || slots > 0 || passes > 0) out.add("classes");
  if (kinds.has("SERVICE") || kinds.has("BOOKING")) out.add("services");
  // Производитель — тот, за кем закреплён хотя бы один паспорт мира: политики паспорта и
  // подтверждения экспертов нужны ему, а не тому, кто чужой товар перепродаёт.
  if (ownedPassports > 0) out.add("manufacturing");
  return [...out];
}

/**
 * Сквозные модули (касса, бухгалтерия, криптоучёт, приём оплаты) виды деятельности не
 * включают — их включает владелец. Но тем, кто ими **уже пользовался**, выключение было бы
 * отнятием работающего: включаем по тем же фактам.
 */
async function overridesOf(companyId: string): Promise<Record<string, boolean>> {
  const [sales, cryptoAddr, cryptoOps, payLinks] = await Promise.all([
    prisma.sale.count({ where: { companyId } }),
    prisma.companyCryptoAddress.count({ where: { companyId } }),
    prisma.companyCryptoOperation.count({ where: { companyId } }),
    prisma.companyPayLink.count({ where: { companyId } }),
  ]);
  const out: Record<string, boolean> = {};
  if (sales > 0) {
    out.till = true;
    out.accounting = true;
  }
  if (cryptoAddr > 0 || cryptoOps > 0) out.cryptoAccounting = true;
  if (payLinks > 0) out.payments = true;
  return out;
}

async function main() {
  const dump = process.argv.includes("--dump");
  const companies = await prisma.company.findMany({
    where: { deletedAt: null },
    select: { id: true, displayName: true, activities: true },
    orderBy: { createdAt: "asc" },
  });

  let changed = 0;
  for (const c of companies) {
    const next = await activitiesOf(c.id);
    const overrides = await overridesOf(c.id);
    const same = next.join(",") === [...c.activities].sort().join(",");
    if (dump) {
      console.log(
        `${c.displayName.padEnd(24).slice(0, 24)} сейчас=[${c.activities.join(",")}] факты=[${next.join(",")}]` +
          ` сквозные=[${Object.keys(overrides).join(",")}]`,
      );
      continue;
    }
    // Уже заполненное не трогаем: владелец мог выбрать виды деятельности сам, и наши
    // факты не должны переписывать его решение.
    if (c.activities.length > 0 || same || next.length === 0) continue;
    await prisma.company.update({
      where: { id: c.id },
      data: { activities: next, ...(Object.keys(overrides).length > 0 ? { moduleOverrides: overrides } : {}) },
    });
    changed++;
    console.log(`${c.displayName}: [${next.join(", ")}] сквозные=[${Object.keys(overrides).join(", ")}]`);
  }
  if (!dump) console.log(`\nпредприятий: ${companies.length}, перенесено: ${changed}`);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
