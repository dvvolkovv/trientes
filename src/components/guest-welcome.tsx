import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ADMIN_BUTTON } from "@/lib/admin-ui";
import { LineIcon, type LineIconName } from "@/components/icons/line-icon";
import type { CardGoal } from "@/lib/person/card-steps";

/**
 * Первый экран гостя (этап 2 ТЗ аналитика, прототип пути гостя 24.12,
 * вариант B «двери сверху» — выбор оставлен мне, взят B: тот, кто пришёл
 * впервые, должен сразу увидеть, зачем ему сайт и что тут можно делать).
 *
 * Три двери несут цель регистрации (`?goal=`), и мастер карточки (IL) после
 * себя ведёт туда, куда человек шёл: на карту, в профиль специалиста или в
 * запуск предприятия. Курсы монет остаются ниже — главная по-прежнему и
 * обзор рынка, просто не первым экраном у того, кто о нас ещё ничего не знает.
 *
 * Вошедшему блок не показывается вовсе: двери у него стоят в кабинете.
 */
const DOORS: { goal: CardGoal; icon: LineIconName }[] = [
  { goal: "buy", icon: "basket" },
  { goal: "pro", icon: "wrench" },
  { goal: "biz", icon: "building" },
];

export async function GuestWelcome({ locale }: { locale: string }) {
  const t = await getTranslations("home.guest");

  return (
    <section className="pt-10 pb-6 md:pt-14">
      <div className="max-w-[760px]">
        <h1 className="text-[28px] font-bold leading-[1.12] tracking-[-0.02em] md:text-[40px]">
          {t("title")}
        </h1>
        <p className="mt-3 text-[15px] text-muted md:text-[17px]">{t("subtitle")}</p>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-3 md:grid-cols-3">
        {DOORS.map((d) => (
          <Link
            key={d.goal}
            href={`/${locale}/register?goal=${d.goal}`}
            className="flex min-w-0 items-start gap-3 rounded-[16px] border border-hairline bg-card p-4 transition-colors hover:border-accent/60"
          >
            <span className="mt-0.5 text-accent">
              <LineIcon name={d.icon} className="h-6 w-6 shrink-0" />
            </span>
            <span className="min-w-0">
              <span className="block font-semibold">{t(`door.${d.goal}.title`)}</span>
              <span className="mt-0.5 block text-sm text-muted">{t(`door.${d.goal}.body`)}</span>
            </span>
          </Link>
        ))}
      </div>

      <div className="mt-5 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
        <Link href={`/${locale}/register`} className={`${ADMIN_BUTTON} sm:w-auto sm:px-8`}>
          {t("register")}
        </Link>
        <p className="text-center text-sm text-muted sm:text-start">
          {t("haveAccount")}{" "}
          <Link href={`/${locale}/login`} className="font-semibold text-foreground underline-offset-4 hover:underline">
            {t("signIn")}
          </Link>
        </p>
      </div>

      <div className="mt-8 grid grid-cols-1 gap-3 md:grid-cols-2">
        <Link
          href={`/${locale}/crypto-map`}
          className="flex min-w-0 items-center gap-3 rounded-[16px] border border-hairline bg-card-alt p-4 transition-colors hover:border-accent/60"
        >
          <LineIcon name="map" className="h-6 w-6 shrink-0 text-accent" />
          <span className="min-w-0">
            <span className="block font-semibold">{t("map.title")}</span>
            <span className="block text-sm text-muted">{t("map.body")}</span>
          </span>
        </Link>
        <Link
          href={`/${locale}/products`}
          className="flex min-w-0 items-center gap-3 rounded-[16px] border border-hairline bg-card-alt p-4 transition-colors hover:border-accent/60"
        >
          <LineIcon name="list" className="h-6 w-6 shrink-0 text-accent" />
          <span className="min-w-0">
            <span className="block font-semibold">{t("catalog.title")}</span>
            <span className="block text-sm text-muted">{t("catalog.body")}</span>
          </span>
        </Link>
      </div>

      <h2 className="mt-10 num text-[11px] uppercase tracking-[0.3em] text-muted">{t("how.title")}</h2>
      <ol className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
        {(["find", "pay", "cashback"] as const).map((k, i) => (
          <li key={k} className="min-w-0 rounded-[16px] border border-hairline bg-card p-4">
            <span className="num text-accent">{i + 1}</span>
            <span className="mt-1 block font-semibold">{t(`how.${k}.title`)}</span>
            <span className="mt-0.5 block text-sm text-muted">{t(`how.${k}.body`)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
