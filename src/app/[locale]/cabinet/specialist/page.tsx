import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { SpecialistProfileForm } from "@/components/specialist/profile-form";
import { readOwnProfile } from "@/lib/specialists/read";
import { defaultAvailability } from "@/lib/specialists/availability";
import { allTimezones } from "@/lib/timezones";

export const dynamic = "force-dynamic";

/**
 * Профиль специалиста — второй слой учётной записи (слайс DB).
 *
 * Своей страницы «включить» и своей страницы «заполнить» нет: это один экран.
 * Выключатель стоит первым и отвечает на единственный вопрос, с которым сюда
 * заходят, — «видят меня соседи или нет».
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
  const profile = await readOwnProfile(user.id);

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={t("cabinetSpecialist.title")}
      backLabel={t("cabinet.hub.back")}
    >
      <p className="mb-4 text-[13px] text-muted">{t("cabinetSpecialist.intro")}</p>
      <SpecialistProfileForm
        locale={locale}
        username={user.username ?? ""}
        enabled={profile?.enabled ?? false}
        timezones={allTimezones()}
        initial={{
          skills: profile?.skills ? [...profile.skills] : [],
          headline: profile?.headline ?? "",
          about: profile?.about ?? "",
          priceText: profile?.priceText ?? "",
          zone: {
            zoneLat: profile?.zoneLat ?? null,
            zoneLon: profile?.zoneLon ?? null,
            zoneLabel: profile?.zoneLabel ?? "",
            radiusKm: profile?.radiusKm ?? 5,
          },
          timezone: profile?.timezone ?? "",
          availability: profile?.availability ?? defaultAvailability(),
          availableNow: profile?.availableNow ?? true,
        }}
      />
    </CabinetSectionShell>
  );
}
