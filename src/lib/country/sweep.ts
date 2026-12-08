/**
 * Разнос задач при изменении правил страны (ТЗ WPP 17: «при изменении правил затронутые
 * паспорта и предложения получают задачу в CRM»), слайс EP.
 *
 * Прогоном, а не внутри нажатия владельца: обход всех предложений страны заставил бы его
 * ждать. Правка требований ставит `rulesChangedAt`, прогон заводит задачи и ставит
 * `tasksSweptAt`.
 *
 * **Одна задача на предприятие**, а не на паспорт: у продавца с пятьюдесятью паспортами
 * пятьдесят задач одному кладовщику — это не поручение, а шум (правило AA о пустых
 * строках отчёта). В задаче сказано, что именно не готово и у скольких позиций.
 */
import { prisma } from "@/lib/prisma";
import { actionableItems } from "@/lib/country/compliance";
import { complianceForOffer } from "@/lib/country/read";
import { rawMessage } from "@/lib/messages-raw";
import { SELLABLE_OFFER } from "@/lib/products/offers-rules";

/** Сторож, а не норма: больше — и прогон пишет это числом в лог (правило BK). */
const MAX_OFFERS = 400;
const MAX_TASKS = 50;

export type CountrySweepStats = {
  profiles: number;
  offers: number;
  companies: number;
  tasks: number;
  skippedCapped: number;
};

export async function runCountryRulesSweep(now = new Date()): Promise<CountrySweepStats> {
  const stats: CountrySweepStats = { profiles: 0, offers: 0, companies: 0, tasks: 0, skippedCapped: 0 };

  const profiles = await prisma.countryProfile.findMany({
    where: { active: true, rulesChangedAt: { not: null } },
    select: { id: true, country: true, rulesChangedAt: true, tasksSweptAt: true },
  });
  const pending = profiles.filter(
    (p) => p.rulesChangedAt && (!p.tasksSweptAt || p.tasksSweptAt.getTime() < p.rulesChangedAt.getTime()),
  );
  if (pending.length === 0) return stats;
  stats.profiles = pending.length;

  const countries = pending.map((p) => p.country);

  // Предложения, которые эти страны затрагивают: названная страна или страна предприятия
  // (пустой список означает её — правило EG).
  const offers = await prisma.productOffer.findMany({
    where: {
      ...SELLABLE_OFFER,
      OR: [
        { sellCountries: { hasSome: countries } },
        { sellCountries: { isEmpty: true }, company: { countryCode: { in: countries } } },
      ],
    },
    take: MAX_OFFERS + 1,
    select: {
      id: true,
      price: true,
      currency: true,
      taxPercent: true,
      returnDays: true,
      returnPolicy: true,
      warrantyMonths: true,
      warrantyTerms: true,
      sellCountries: true,
      countryTerms: {
        select: {
          country: true,
          price: true,
          currency: true,
          taxPercent: true,
          cashbackPercent: true,
          deliveryDays: true,
          deliveryNote: true,
          returnDays: true,
          returnPolicy: true,
          warrantyMonths: true,
          warrantyTerms: true,
        },
      },
      product: {
        select: {
          id: true,
          name: true,
          language: true,
          hsCode: true,
          originCountry: true,
          documents: true,
          warrantyMonths: true,
        },
      },
      company: {
        select: {
          id: true,
          displayName: true,
          countryCode: true,
          country: true,
          taxRegime: true,
          returnDays: true,
          returnPolicy: true,
        },
      },
    },
  });
  if (offers.length > MAX_OFFERS) stats.skippedCapped = offers.length - MAX_OFFERS;
  const list = offers.slice(0, MAX_OFFERS);
  stats.offers = list.length;

  // Сводим по предприятию: что не готово и у скольких позиций.
  const byCompany = new Map<
    string,
    { name: string; codes: Set<string>; countries: Set<string>; products: Set<string> }
  >();

  for (const offer of list) {
    const results = await complianceForOffer(
      {
        product: {
          language: offer.product.language,
          hsCode: offer.product.hsCode,
          originCountry: offer.product.originCountry,
          documents: offer.product.documents,
          warrantyMonths: offer.product.warrantyMonths,
        },
        offer: {
          taxPercent: offer.taxPercent === null ? null : Number(offer.taxPercent),
          returnDays: offer.returnDays,
          returnPolicy: offer.returnPolicy,
          warrantyMonths: offer.warrantyMonths,
          warrantyTerms: offer.warrantyTerms,
          price: Number(offer.price),
          currency: offer.currency,
          sellCountries: offer.sellCountries,
          // Decimal → число: страновые условия читаются тем же видом строки, что в
          // кабинете (`readOfferCountryTerms`), иначе правило EI получило бы другой тип.
          countryTerms: offer.countryTerms.map((t) => ({
            country: t.country,
            price: t.price === null ? null : Number(t.price),
            currency: t.currency,
            taxPercent: t.taxPercent === null ? null : Number(t.taxPercent),
            cashbackPercent: t.cashbackPercent === null ? null : Number(t.cashbackPercent),
            deliveryDays: t.deliveryDays,
            deliveryNote: t.deliveryNote,
            returnDays: t.returnDays,
            returnPolicy: t.returnPolicy,
            warrantyMonths: t.warrantyMonths,
            warrantyTerms: t.warrantyTerms,
          })),
        },
        company: {
          countryCode: offer.company.countryCode,
          country: offer.company.country,
          taxRegime: offer.company.taxRegime,
          returnDays: offer.company.returnDays,
          returnPolicy: offer.company.returnPolicy,
        },
      },
      now,
    );

    for (const r of results) {
      // Только изменённые страны: пробел в стране, правил которой никто не трогал, — это
      // не новость, и задача о нём пришла бы ни с того ни с сего.
      if (!countries.includes(r.country)) continue;
      const items = actionableItems(r);
      if (items.length === 0) continue;
      const entry =
        byCompany.get(offer.company.id) ??
        { name: offer.company.displayName, codes: new Set<string>(), countries: new Set<string>(), products: new Set<string>() };
      for (const i of items) entry.codes.add(i.code);
      entry.countries.add(r.country);
      entry.products.add(offer.product.id);
      byCompany.set(offer.company.id, entry);
    }
  }
  stats.companies = byCompany.size;

  for (const [companyId, entry] of byCompany) {
    if (stats.tasks >= MAX_TASKS) {
      stats.skippedCapped += 1;
      continue;
    }
    // Задача **без автора и без исполнителя** (приём CO): правило не человек, а кому её
    // взять — решает предприятие. Язык — кабинета владельца предприятия: задачу читает он
    // (прецедент AO «заготовки на языке кабинета заявителя»).
    const owner = await prisma.companyMember.findFirst({
      where: { companyId, role: "OWNER" },
      orderBy: { createdAt: "asc" },
      select: { user: { select: { preferredLocale: true } } },
    });
    const locale = owner?.user.preferredLocale ?? "en";
    const countriesText = [...entry.countries].sort().join(", ");
    // Пункты — **словами**, а не кодами: строка «hs_code_missing, language_missing» не
    // читается ни на одном языке (болезнь `TASK_CREATED` в BF и единиц в DG).
    const gaps: string[] = [];
    for (const code of [...entry.codes].sort()) gaps.push(await rawMessage(locale, `compliance.gap.${code}`));
    const title = await rawMessage(locale, "compliance.task.title", { countries: countriesText });
    const details = await rawMessage(locale, "compliance.task.details", {
      countries: countriesText,
      items: gaps.join(", "),
      count: entry.products.size,
    });
    await prisma.companyTask.create({
      data: {
        companyId,
        title: title.slice(0, 200),
        details: details.slice(0, 4000),
        priority: "NORMAL",
        createdById: null,
      },
    });
    stats.tasks += 1;
  }

  await prisma.countryProfile.updateMany({
    where: { id: { in: pending.map((p) => p.id) } },
    data: { tasksSweptAt: now },
  });

  return stats;
}
