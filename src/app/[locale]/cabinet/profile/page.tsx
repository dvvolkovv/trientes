import { cookies } from "next/headers";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { authSessionCookieName } from "@/lib/session";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { ProfileHeader } from "@/components/cabinet/profile-header";
import { ProfileSection } from "@/components/cabinet/profile-section";
import { SettingsSection } from "@/components/cabinet/settings-section";
import { SecuritySection } from "@/components/cabinet/security-section";
import { DataSection } from "@/components/cabinet/data-section";
import { NotificationsSection } from "@/components/cabinet/notifications-section";
import { PersonProfileSection } from "@/components/cabinet/person-profile-section";
import { prisma } from "@/lib/prisma";
import { PERSON_FIELD_KEYS, levelOf, type CvEntry } from "@/lib/person/profile";

export const dynamic = "force-dynamic";

/**
 * «Мой профиль» — единственная дверь к себе (слайс BT): кто я, мои данные, мои
 * настройки, моя безопасность. Отдельных разделов «Настройки» и «Второй фактор»
 * на хабе больше нет: три двери к одному предмету это три места, где человек
 * ищет одно и то же.
 */
export default async function CabinetSectionPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/profile");
  const t = await getTranslations();
  const jar = await cookies();
  // Публичная сторона человека: «о себе» и резюме с уровнем видимости у
  // каждого поля (ТЗ универсального профиля).
  const person = await prisma.personProfile.findUnique({ where: { userId: user.id } });
  const entries = (raw: unknown): CvEntry[] =>
    Array.isArray(raw)
      ? (raw as Record<string, unknown>[]).map((r) => ({
          title: String(r.title ?? ""),
          org: String(r.org ?? ""),
          from: String(r.from ?? ""),
          to: String(r.to ?? ""),
          note: String(r.note ?? ""),
        }))
      : [];
  const levels: Record<string, string> = {};
  for (const key of PERSON_FIELD_KEYS) levels[key] = levelOf(person?.visibility, key);

  const fullName =
    [user.firstName, user.lastName].filter(Boolean).join(" ") || user.name || (user.username ?? "");

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={t("cabinet.profile.title")}
      backLabel={t("cabinet.hub.back")}
    >
      <div className="flex flex-col gap-8">
        <ProfileHeader
          name={fullName}
          username={user.username ?? ""}
          email={user.email}
          emailVerified={!!user.emailVerified}
          phone={user.phone}
          image={user.image}
        />

        <section className="flex flex-col gap-4">
          <h2 className="text-[20px] font-bold tracking-[-0.02em] md:text-[24px]">
            {t("cabinet.profile.dataTitle")}
          </h2>
          <ProfileSection
            initial={{
              username: user.username ?? "",
              firstName: user.firstName ?? "",
              lastName: user.lastName ?? "",
              phone: user.phone ?? "",
              email: user.email ?? "",
              emailVerified: !!user.emailVerified,
            }}
          />
        </section>

        <PersonProfileSection
          initial={{
            bio: person?.bio ?? "",
            city: person?.city ?? "",
            countryCode: person?.countryCode ?? "",
            languages: person?.languages ?? [],
            socials: Array.isArray(person?.socials)
              ? (person?.socials as Record<string, unknown>[]).map((s) => String(s.url ?? "")).filter(Boolean)
              : [],
            experience: entries(person?.experience),
            education: entries(person?.education),
            skills: person?.skills ?? [],
            certificates: entries(person?.certificates),
            portfolioUrl: person?.portfolioUrl ?? "",
            visibility: levels,
            username: user.username ?? "",
          }}
        />

        <SettingsSection
          initialLocale={user.preferredLocale}
          initialCurrency={user.preferredCurrency}
          initialTheme={user.preferredTheme}
        />

        {/* Уведомления (слайс GH): каналы, предел и тихие часы — одно место на
            все уведомления проекта, а не настройка ценовых оповещений. */}
        <NotificationsSection userId={user.id} locale={locale} />

        <SecuritySection
          locale={locale}
          userId={user.id}
          role={user.role}
          hasPassword={!!user.passwordHash}
          currentSessionToken={jar.get(authSessionCookieName())?.value ?? null}
        />

        <DataSection locale={locale} userId={user.id} />
      </div>
    </CabinetSectionShell>
  );
}
