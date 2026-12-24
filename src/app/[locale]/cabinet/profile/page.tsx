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
import Link from "next/link";
import { PROFILE_TABS, parseProfileTab } from "@/lib/cabinet/profile-tabs";
import { ProfileHashTab } from "@/components/cabinet/profile-hash-tab";
import { ADMIN_BUTTON, ADMIN_TAB, ADMIN_TAB_STRIP, adminChoiceLook } from "@/lib/admin-ui";
import { LineIcon } from "@/components/icons/line-icon";

export const dynamic = "force-dynamic";

/**
 * «Мой профиль» — единственная дверь к себе (слайс BT): кто я, мои данные, мои
 * настройки, моя безопасность. Отдельных разделов «Настройки» и «Второй фактор»
 * на хабе больше нет: три двери к одному предмету это три места, где человек
 * ищет одно и то же.
 *
 * С 24.12.2026 — пятью вкладками (этап 2 ТЗ аналитика): карточка,
 * профессиональный профиль, вход и безопасность, настройки, мои данные. Поля те
 * же, рисуется только выбранная вкладка: у страницы семь разделов, и каждый
 * читает базу сам — отрисовывать скрытые значило бы платить запросами за то,
 * чего человек не видит.
 */
export default async function CabinetSectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { locale } = await params;
  const tab = parseProfileTab((await searchParams).tab);
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/profile");
  const t = await getTranslations();
  const jar = await cookies();
  // Публичная сторона человека: «о себе» и резюме с уровнем видимости у
  // каждого поля (ТЗ универсального профиля).
  const [person, specialist] = await Promise.all([
    prisma.personProfile.findUnique({ where: { userId: user.id } }),
    prisma.specialistProfile.findUnique({ where: { userId: user.id }, select: { enabled: true } }),
  ]);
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

        <nav className={`${ADMIN_TAB_STRIP} -mx-4 md:mx-0`} aria-label={t("cabinet.profile.tabs.label")}>
          {PROFILE_TABS.map((key) => {
            const look = adminChoiceLook(null, key === tab);
            return (
              <Link
                key={key}
                href={key === "card" ? `/${locale}/cabinet/profile` : `/${locale}/cabinet/profile?tab=${key}`}
                aria-current={key === tab ? "page" : undefined}
                className={`${ADMIN_TAB} ${look.className}`}
                scroll={false}
              >
                {t(`cabinet.profile.tabs.${key}`)}
              </Link>
            );
          })}
        </nav>
        <ProfileHashTab current={tab} />

        {tab === "card" ? (
          <>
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

          </>
        ) : null}

        {tab === "pro" ? (
          <section className="flex flex-col items-center gap-3 rounded-[16px] border border-hairline bg-card p-6 text-center">
            <span className="text-accent">
              <LineIcon name="wrench" className="h-7 w-7 shrink-0" />
            </span>
            <h2 className="text-[20px] font-bold tracking-[-0.02em]">
              {t(specialist ? "cabinet.profile.pro.haveTitle" : "cabinet.profile.pro.becomeTitle")}
            </h2>
            <p className="max-w-[520px] text-sm text-muted">
              {t(specialist?.enabled
                ? "cabinet.profile.pro.onBody"
                : specialist
                  ? "cabinet.profile.pro.offBody"
                  : "cabinet.profile.pro.becomeBody")}
            </p>
            <Link href={`/${locale}/cabinet/specialist`} className={`${ADMIN_BUTTON} max-w-[360px]`}>
              {t(specialist ? "cabinet.profile.pro.open" : "cabinet.profile.pro.become")}
            </Link>
          </section>
        ) : null}

        {tab === "security" ? (
          <>
        <SecuritySection
          locale={locale}
          userId={user.id}
          role={user.role}
          hasPassword={!!user.passwordHash}
          currentSessionToken={jar.get(authSessionCookieName())?.value ?? null}
        />

          </>
        ) : null}

        {tab === "settings" ? (
          <>
        <SettingsSection
          initialLocale={user.preferredLocale}
          initialCurrency={user.preferredCurrency}
          initialTheme={user.preferredTheme}
        />

        {/* Уведомления (слайс GH): каналы, предел и тихие часы — одно место на
            все уведомления проекта, а не настройка ценовых оповещений. */}
        <NotificationsSection userId={user.id} locale={locale} />

          </>
        ) : null}

        {tab === "data" ? (
        <DataSection locale={locale} userId={user.id} />
        ) : null}
      </div>
    </CabinetSectionShell>
  );
}
