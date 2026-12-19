import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { sanitizeFintechSocials } from "@/lib/fintech";
import { safeHttpUrl } from "@/lib/safe-url";
import { localizedProse } from "@/lib/localized-prose";
import { serializeJsonLd } from "@/lib/json-ld";
import { TranslatedBadge } from "@/components/coin-card/translated-badge";
import { siteDomain } from "@/lib/claims/domain-subject";
import { claimInboxAddress } from "@/lib/claims/mailbox";

export const dynamic = "force-dynamic";

const SITE = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  const row = await prisma.fintechCompany.findUnique({
    where: { slug },
    select: { displayName: true, description: true, logoUrl: true, status: true },
  });
  if (!row || row.status !== "APPROVED") return {};
  const tm = await getTranslations({ locale, namespace: "common.meta" });
  const title = tm("fintechTitle", { name: row.displayName });
  const description = row.description?.slice(0, 200) ?? tm("fintechDescription", { name: row.displayName });
  const canonical = `${SITE}/${locale}/fintech/${slug}`;
  return {
    title, description,
    alternates: { canonical },
    openGraph: { title, description, url: canonical },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function FintechDetail({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<{ orig?: string }>;
}) {
  const { locale, slug } = await params;
  const { orig } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("fintech");

  const row = await prisma.fintechCompany.findUnique({ where: { slug } });
  if (!row || row.status !== "APPROVED") notFound();

  // Описание и сводку комиссий пишет сам сервис — показываем на языке интерфейса.
  const about = await localizedProse({
    ns: "fintech",
    id: row.id,
    locale,
    sourceLocale: null,
    fields: { description: row.description, feesSummary: row.feesSummary },
    original: orig === "1",
  });

  const socials = sanitizeFintechSocials(row.socials);
  const website = safeHttpUrl(row.website);
  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Fintech", item: `${SITE}/${locale}/fintech` },
      { "@type": "ListItem", position: 2, name: row.displayName, item: `${SITE}/${locale}/fintech/${slug}` },
    ],
  };

  return (
    <main className="bg-bg">
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbLd) }}
      />
      <div className="max-w-[1200px] mx-auto px-4 md:px-12 xl:px-20 py-12">
        <header className="flex flex-col md:flex-row items-start gap-6 mb-10">
          {row.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={row.logoUrl} alt="" className="h-24 w-24 rounded-2xl object-cover bg-card border border-hairline" />
          ) : (
            <div className="h-24 w-24 rounded-2xl bg-card border border-hairline" />
          )}
          <div className="flex-1 min-w-0">
            <div className="num text-[11px] uppercase tracking-[0.3em] text-muted mb-2">{t("breadcrumb")}</div>
            <h1 className="text-[36px] md:text-[48px] font-bold tracking-[-0.03em]">{row.displayName}</h1>
            {row.legalName ? <p className="text-muted text-sm mt-1">{row.legalName}</p> : null}
            {website ? (
              <a href={website} target="_blank" rel="noopener noreferrer"
                className="inline-block mt-3 text-accent hover:underline text-sm">
                {website.replace(/^https?:\/\//, "")}
              </a>
            ) : null}
          </div>
        </header>

        {about.fields.description ? (
          <section className="mb-10">
            <p className="text-[16px] leading-[1.6] text-foreground/90 whitespace-pre-line">{about.fields.description}</p>
            {about.translated ? (
              <p className="mt-1">
                <TranslatedBadge originalHref={`/${locale}/fintech/${slug}?orig=1`} />
              </p>
            ) : null}
          </section>
        ) : null}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Section title={t("sections.services")}>
            <div className="flex flex-wrap gap-2">
              {row.services.map((s) => (
                <span key={s} className="rounded-md bg-card px-2 py-1 text-[12px] border border-hairline">
                  {t(`services.${s}`)}
                </span>
              ))}
            </div>
          </Section>

          {row.kycLevel ? (
            <Section title={t("sections.kyc")}>
              <p className="text-sm">{t(`kyc.${row.kycLevel}`)}</p>
            </Section>
          ) : null}

          {row.availableIn.length > 0 ? (
            <Section title={t("sections.availableIn")}>
              <div className="flex flex-wrap gap-1.5">
                {row.availableIn.map((cc) => (
                  <span key={cc} className="num text-[11px] uppercase tracking-wider bg-card px-2 py-1 rounded border border-hairline">{cc}</span>
                ))}
              </div>
            </Section>
          ) : null}

          {row.supportedFiats.length > 0 ? (
            <Section title={t("sections.fiats")}>
              <p className="text-sm">{row.supportedFiats.join(" · ")}</p>
            </Section>
          ) : null}

          {row.supportedCoinIds.length > 0 ? (
            <Section title={t("sections.coins")}>
              <p className="text-sm capitalize">{row.supportedCoinIds.join(", ")}</p>
            </Section>
          ) : null}

          {(row.countryCode || row.city || row.address) ? (
            <Section title={t("sections.hq")}>
              <p className="text-sm">
                {[row.address, row.city, row.countryCode].filter(Boolean).join(", ")}
              </p>
            </Section>
          ) : null}

          {row.feesSummary ? (
            <Section title={t("sections.fees")}>
              <p className="text-sm whitespace-pre-line">{about.fields.feesSummary}</p>
            </Section>
          ) : null}

          {(row.appStoreUrl || row.playStoreUrl) ? (
            <Section title={t("sections.apps")}>
              <div className="flex gap-3">
                {row.appStoreUrl ? <a href={safeHttpUrl(row.appStoreUrl) ?? "#"} target="_blank" rel="noopener noreferrer" className="text-accent text-sm hover:underline">App Store</a> : null}
                {row.playStoreUrl ? <a href={safeHttpUrl(row.playStoreUrl) ?? "#"} target="_blank" rel="noopener noreferrer" className="text-accent text-sm hover:underline">Play Store</a> : null}
              </div>
            </Section>
          ) : null}

          {socials.length > 0 ? (
            <Section title={t("sections.socials")}>
              <div className="flex flex-wrap gap-3">
                {socials.map((s) => (
                  <a key={s.url} href={s.url} target="_blank" rel="noopener noreferrer" className="text-accent text-sm hover:underline">
                    {s.network}
                  </a>
                ))}
              </div>
            </Section>
          ) : null}

          {/* Запись каталога завели мы, а не сервис: пока у неё нет владельца,
              приглашаем его забрать — письмом с домена своего сайта (слайс CI).
              Ящик не читается — приглашения нет вовсе: инструкция «напишите
              нам» без чтения ящика ведёт в тишину. */}
          {row.ownerUserId === null && claimInboxAddress() !== null && siteDomain(row.website) ? (
            <Section title={t("claim.title")}>
              <p className="text-sm text-muted">
                {t("claim.body", { domain: siteDomain(row.website) as string })}
              </p>
              <a
                href={`/${locale}/for-projects?domain=${encodeURIComponent(siteDomain(row.website) as string)}`}
                className="mt-2 inline-block text-sm font-semibold text-accent hover:underline"
              >
                {t("claim.cta")}
              </a>
            </Section>
          ) : null}
        </div>
      </div>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-card border border-hairline rounded-2xl p-5">
      <h2 className="num text-[11px] uppercase tracking-[0.25em] text-muted mb-3">{title}</h2>
      {children}
    </section>
  );
}
