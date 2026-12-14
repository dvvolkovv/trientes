import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { SpecialistProfileForm } from "@/components/specialist/profile-form";
import { readOwnProfile } from "@/lib/specialists/read";
import { readOwnServices } from "@/lib/specialists/service-read";
import { ServicesManager } from "@/components/specialist/services-manager";
import { OpenToOffersForm } from "@/components/specialist/open-to-offers-form";
import { readOpenToOffers } from "@/lib/specialists/offers-read";
import { allTimezones } from "@/lib/timezones";
import Link from "next/link";
import { CARD_PANEL } from "@/lib/company-card-ui";

export const dynamic = "force-dynamic";

/**
 * Профиль специалиста — второй слой учётной записи (слайс DB, перестроен в GF).
 *
 * Экран один: выключатель, слова о себе, пояс — и список направлений. Своей
 * страницы «мои направления» не заводим: это тот же вопрос «что я предлагаю», и
 * вторая дверь к нему разошлась бы с первой (правило BW).
 */
export default async function CabinetSpecialistPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/specialist");
  const t = await getTranslations();
  const [profile, services, offers] = await Promise.all([
    readOwnProfile(user.id),
    readOwnServices(user.id),
    readOpenToOffers(user.id),
  ]);

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={t("cabinetSpecialist.title")}
      backLabel={t("cabinet.hub.back")}
    >
      <p className="mb-4 text-[13px] text-muted">{t("cabinetSpecialist.intro")}</p>
      {/* Отметка компании (слайс DD) — здесь, потому что её ставит предприятие,
          а читают её на **его** карточке: человек должен видеть, что о нём
          написано, и знать, где эту связь снять. */}
      {profile && profile.companies.length > 0 ? (
        <div className={`${CARD_PANEL} mb-4`}>
          <div className="text-[13px] font-semibold">{t("cabinetSpecialist.marks.title")}</div>
          <ul className="mt-2 space-y-1">
            {profile.companies.map((c) => (
              <li key={c.id} className="text-[13px]">
                <Link
                  href={`/${locale}/cabinet/companies/${c.id}`}
                  className="font-semibold underline hover:text-accent"
                >
                  {c.name}
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] text-muted">{t("cabinetSpecialist.marks.hint")}</p>
        </div>
      ) : null}
      {/* Оценки за занятия (слайс FJ) — здесь, потому что это его оценка: карточка
          бывает выключена, а знать, как оценили его работу, он вправе всегда. */}
      {profile?.classRating && profile.classRating.average !== null ? (
        <div className={`${CARD_PANEL} mb-4`}>
          <div className="text-[13px] font-semibold">{t("cabinetSpecialist.classRating.title")}</div>
          <p className="num mt-1 text-[22px] font-bold">
            {profile.classRating.average.toFixed(1)}
            <span className="text-accent"> ★</span>
          </p>
          <p className="mt-1 text-[13px] text-muted">
            {t("cabinetSpecialist.classRating.votes", { votes: profile.classRating.count })}
          </p>
          <p className="mt-2 text-[12px] text-muted">{t("cabinetSpecialist.classRating.hint")}</p>
        </div>
      ) : null}
      <SpecialistProfileForm
        locale={locale}
        username={user.username ?? ""}
        enabled={profile?.enabled ?? false}
        timezones={allTimezones()}
        initial={{
          headline: profile?.headline ?? "",
          about: profile?.about ?? "",
          timezone: profile?.timezone ?? "",
        }}
      />

      {/* Открыт для предложений компаний (слайс GG) — между профилем и
          направлениями: это настройка человека, но говорит она о работе, и
          направления она же и перечисляет. */}
      <div className="mt-4">
        <OpenToOffersForm
          initial={offers}
          services={services.map((s) => ({ id: s.id, title: s.title }))}
        />
      </div>

      {/* Направления (слайс GF) — ниже профиля: сперва «я на платформе», потом
          «вот что я делаю». Список и карточка те же, что видит покупатель. */}
      <div className="mt-4">
        <ServicesManager
          locale={locale}
          services={services}
          profileEnabled={profile?.enabled ?? false}
        />
      </div>
    </CabinetSectionShell>
  );
}
