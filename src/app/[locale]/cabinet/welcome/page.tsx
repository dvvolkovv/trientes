import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { prisma } from "@/lib/prisma";
import { safeNext } from "@/lib/safe-next";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { CardWizard } from "@/components/cabinet/card-wizard";
import { levelOf } from "@/lib/person/profile";
import { cardProgress, parseCardGoal, parseCardStep, type CardFacts } from "@/lib/person/card-steps";

export const dynamic = "force-dynamic";

/**
 * Мастер личной карточки из шести шагов (слайс IL). Сюда ведёт регистрация, а
 * позже — полоса заполненности кабинета (`?step=` открывает нужный шаг).
 *
 * Мастер — указатель, а не вторые формы: каждое поле пишется той же дверью, что
 * в профиле (`updateProfile`, `setUsername`, аватар, `setInterest`,
 * `savePersonProfilePatch`, `setNotifyDailyLimit`) — правило BW.
 */
export default async function WelcomePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ step?: string; next?: string; goal?: string }>;
}) {
  const { locale } = await params;
  const q = await searchParams;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/welcome");
  const t = await getTranslations();

  const [person, interests, pushSubscriptions] = await Promise.all([
    prisma.personProfile.findUnique({ where: { userId: user.id } }),
    prisma.userInterest.findMany({ where: { userId: user.id }, select: { key: true, verdict: true } }),
    prisma.pushSubscription.count({ where: { userId: user.id } }),
  ]);

  const facts: CardFacts = {
    firstName: user.firstName,
    image: user.image,
    city: person?.city ?? null,
    countryCode: person?.countryCode ?? null,
    interests: interests.length,
    notifyDailyLimit: user.notifyDailyLimit,
    pushSubscriptions,
    visibility: person?.visibility ?? null,
  };
  const progress = cardProgress(facts);

  // `next` — то место, откуда человека позвали зарегистрироваться; без него
  // возвращаться некуда, и экран «Готово» ведёт по цели. Свой же кабинет
  // возвратом не считается: туда ведёт кнопка ниже.
  const back = q.next ? safeNext(q.next, locale) : null;
  const returnTo = back && back !== `/${locale}/cabinet` ? back : null;

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={t("cardWizard.title")}
      backLabel={t("cabinet.hub.back")}
    >
      <CardWizard
        locale={locale}
        initialStep={parseCardStep(q.step) ?? progress.next ?? "name"}
        goal={parseCardGoal(q.goal)}
        returnTo={returnTo}
        done={progress.done}
        initial={{
          username: user.username ?? "",
          firstName: user.firstName ?? "",
          lastName: user.lastName ?? "",
          phone: user.phone ?? "",
          email: user.email ?? "",
          image: user.image,
          city: person?.city ?? "",
          countryCode: person?.countryCode ?? "",
          interests: Object.fromEntries(interests.map((i) => [i.key, i.verdict])),
          dailyLimit: user.notifyDailyLimit,
          visName: levelOf(person?.visibility, "name"),
          visCity: levelOf(person?.visibility, "city"),
        }}
      />
    </CabinetSectionShell>
  );
}
