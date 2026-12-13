import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { personViewerFor } from "@/lib/person/viewer";
import { hasAnything, visibleProfile, type PersonViewer } from "@/lib/person/profile";
import { CARD_ACTION, CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { ShareButton } from "@/components/share-button";
import { countryLabel } from "@/lib/country-label";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/** Предпросмотр «как меня видят»: только своему профилю и только вниз по правам. */
function previewAs(raw: string | undefined, real: PersonViewer): PersonViewer {
  if (real !== "self") return real;
  if (raw === "guest" || raw === "company") return raw;
  return "self";
}

async function load(username: string) {
  const user = await prisma.user.findUnique({
    where: { username: username.toLowerCase() },
    select: {
      id: true,
      name: true,
      firstName: true,
      lastName: true,
      username: true,
      image: true,
      email: true,
      phone: true,
      personProfile: true,
      specialistProfile: { select: { enabled: true, headline: true } },
    },
  });
  return user;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; username: string }>;
}): Promise<Metadata> {
  const { locale, username } = await params;
  const t = await getTranslations({ locale, namespace: "person" });
  const user = await load(username);
  if (!user) return { title: { absolute: t("notFoundTitle") }, robots: { index: false, follow: false } };
  return {
    title: { absolute: t("metaTitle", { name: `@${user.username ?? username}` }) },
    // Поиску страницу не отдаём — по той же причине, что карточку специалиста
    // (DB): открытая регистрация плюс свободный текст это приглашение спаму, а
    // ни верификации, ни отзывов у личной страницы пока нет.
    robots: { index: false, follow: false },
  };
}

/**
 * Публичная страница человека: `/{язык}/u/<ник>`.
 *
 * Показывает ровно то, что человек открыл сам (ТЗ универсального профиля:
 * «человек сам решает, что показывать»), поэтому умолчание закрытое и страница
 * у ненастроенного профиля честно говорит, что показывать нечего.
 *
 * Правило видимости одно на страницу и на предпросмотр — `visibleProfile`:
 * второй набор правил разошёлся бы с первым (урок BX о двух сборках витрины).
 */
export default async function PersonPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; username: string }>;
  searchParams: Promise<{ as?: string }>;
}) {
  const { locale, username } = await params;
  const { as } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("person");
  const user = await load(username);
  if (!user || !user.username) notFound();

  const session = await auth();
  const viewerId = (session?.user as { id?: string } | undefined)?.id ?? null;
  const real = await personViewerFor(user.id, viewerId);
  const viewer = previewAs(as, real);

  const fullName =
    [user.firstName, user.lastName].filter(Boolean).join(" ") || user.name || null;
  const card = visibleProfile(user.personProfile, { ...user, name: fullName }, viewer);
  const pro = user.specialistProfile?.enabled ?? false;
  const url = `https://trientes.org/${locale}/u/${user.username}`;
  const empty = !hasAnything(card);

  const entryList = (
    rows: { title: string; org: string; from: string; to: string; note: string }[],
  ) => (
    <ul className="flex flex-col gap-3">
      {rows.map((row, i) => (
        <li key={i} className="border-t border-hairline pt-3 first:border-0 first:pt-0">
          <p className="font-semibold text-sm">{row.title}</p>
          {(row.org || row.from || row.to) && (
            <p className="num text-[12px] text-muted">
              {[row.org, [row.from, row.to].filter(Boolean).join(" — ")].filter(Boolean).join(" · ")}
            </p>
          )}
          {row.note && <p className="text-[13px] text-muted mt-1">{row.note}</p>}
        </li>
      ))}
    </ul>
  );

  return (
    <main className={ADMIN_COLUMN}>
      {real === "self" && (
        /* Предпросмотр «Как меня видят» — та же страница теми же правилами, а не
           вторая её сборка. */
        <div className="rounded-[16px] border border-hairline bg-card-alt p-3 mb-4">
          <p className="text-[12px] text-muted mb-2">{t("previewTitle")}</p>
          <div className="grid grid-cols-3 gap-2">
            {(["self", "company", "guest"] as const).map((key) => (
              <Link
                key={key}
                href={key === "self" ? `/${locale}/u/${user.username}` : `/${locale}/u/${user.username}?as=${key}`}
                className={
                  "text-center text-[12px] py-2 rounded-md border " +
                  (viewer === key
                    ? "bg-foreground text-bg border-transparent font-semibold"
                    : "border-hairline text-muted")
                }
              >
                {t(`preview.${key}`)}
              </Link>
            ))}
          </div>
        </div>
      )}

      <header className={CARD_PANEL}>
        <div className="flex items-center gap-4">
          {card.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={card.image} alt="" width={64} height={64}
              className="rounded-full border border-hairline object-cover w-16 h-16" />
          ) : (
            <span className="w-16 h-16 rounded-full border border-hairline bg-card-alt grid place-items-center text-xl font-bold text-muted">
              {(card.name ?? user.username).slice(0, 1).toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            {card.name && <h1 className="text-[22px] font-bold tracking-[-0.02em]">{card.name}</h1>}
            <p className="num text-sm text-muted">@{user.username}</p>
            {(card.city || card.countryCode) && (
              <p className="text-[13px] text-muted">
                {[card.city, card.countryCode ? countryLabel(locale, card.countryCode) : null]
                  .filter(Boolean)
                  .join(", ")}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 mt-4">
          {pro && (
            <Link href={`/${locale}/pro/${user.username}`} className={CARD_ACTION + " bg-foreground text-bg"}>
              {t("openSpecialist")}
            </Link>
          )}
          <ShareButton
            payload={{ title: `@${user.username}`, url }}
            className={CARD_ACTION}
          />
        </div>
      </header>

      {empty ? (
        <section className={CARD_PANEL + " mt-4"}>
          <p className="text-sm text-muted">
            {viewer === "self" ? t("emptySelf") : t("empty")}
          </p>
        </section>
      ) : (
        <div className="flex flex-col gap-4 mt-4">
          {card.bio && (
            <section className={CARD_PANEL}>
              <h2 className={CARD_HEADING}>{t("about")}</h2>
              <p className="text-sm whitespace-pre-wrap mt-2">{card.bio}</p>
            </section>
          )}

          {(card.email || card.phone || card.socials.length > 0 || card.portfolioUrl) && (
            <section className={CARD_PANEL}>
              <h2 className={CARD_HEADING}>{t("contacts")}</h2>
              <ul className="flex flex-col gap-2 mt-2 text-sm">
                {card.email && <li className="num">{card.email}</li>}
                {card.phone && <li className="num">{card.phone}</li>}
                {card.socials.map((s) => (
                  <li key={s.url}>
                    <a href={s.url} target="_blank" rel="nofollow noopener noreferrer" className="num underline">
                      {new URL(s.url).host}
                    </a>
                  </li>
                ))}
                {card.portfolioUrl && (
                  <li>
                    <a href={card.portfolioUrl} target="_blank" rel="nofollow noopener noreferrer" className="num underline">
                      {t("portfolio")}
                    </a>
                  </li>
                )}
              </ul>
            </section>
          )}

          {card.languages.length > 0 && (
            <section className={CARD_PANEL}>
              <h2 className={CARD_HEADING}>{t("languages")}</h2>
              <p className="text-sm mt-2">
                {card.languages
                  .map((code) => {
                    try {
                      return new Intl.DisplayNames([intlLocale(locale)], { type: "language" }).of(code) ?? code;
                    } catch {
                      return code;
                    }
                  })
                  .join(" · ")}
              </p>
            </section>
          )}

          {card.skills.length > 0 && (
            <section className={CARD_PANEL}>
              <h2 className={CARD_HEADING}>{t("skills")}</h2>
              <ul className="flex flex-wrap gap-2 mt-2">
                {card.skills.map((s) => (
                  <li key={s} className="text-[12px] border border-hairline rounded-full px-3 py-1">{s}</li>
                ))}
              </ul>
            </section>
          )}

          {card.experience.length > 0 && (
            <section className={CARD_PANEL}>
              <h2 className={CARD_HEADING}>{t("experience")}</h2>
              <div className="mt-2">{entryList(card.experience)}</div>
            </section>
          )}

          {card.education.length > 0 && (
            <section className={CARD_PANEL}>
              <h2 className={CARD_HEADING}>{t("education")}</h2>
              <div className="mt-2">{entryList(card.education)}</div>
            </section>
          )}

          {card.certificates.length > 0 && (
            <section className={CARD_PANEL}>
              <h2 className={CARD_HEADING}>{t("certificates")}</h2>
              <div className="mt-2">{entryList(card.certificates)}</div>
            </section>
          )}
        </div>
      )}
    </main>
  );
}
