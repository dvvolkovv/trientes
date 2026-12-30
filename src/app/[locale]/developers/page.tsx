import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import { API_SCOPES } from "@/lib/public-api/scopes";
import { PUBLIC_PER_HOUR, PUBLIC_PER_MINUTE } from "@/lib/public-api/rate";
import { API_RATE_PER_HOUR } from "@/lib/merchant-api/keys";
import { AUTOMATION_EVENTS } from "@/lib/automation/events";

export const dynamic = "force-dynamic";

const SITE = "https://trientes.org";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "developers" });
  return {
    title: { absolute: `${t("title")} · Trientes` },
    description: t("subtitle"),
    alternates: {
      canonical: `${SITE}/${locale}/developers`,
      languages: Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l, `${SITE}/${l}/developers`])),
    },
  };
}

/**
 * Портал разработчика (ТЗ 16.3, слайс EM).
 *
 * Страница говорит четыре вещи: что можно читать без ключа, что читается ключом, **что
 * пишется** ключом (слайс EN) и чего у нас нет — правки паспорта, SDK, песочницы, формата
 * цифрового паспорта ЕС и чтения реестра из блокчейна. Последнее перечислено вслух
 * нарочно: список «готовых интеграций», за которым ничего не стоит, хуже его отсутствия
 * (правило BI).
 */
export default async function DevelopersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("developers");

  const Card = ({ title, children }: { title: string; children: React.ReactNode }) => (
    <section className="rounded-[20px] border border-hairline bg-card p-5 md:p-7">
      <h2 className="mb-2 text-[18px] font-bold tracking-[-0.02em]">{title}</h2>
      <div className="space-y-2 text-[13.5px] leading-relaxed text-muted">{children}</div>
    </section>
  );

  const Code = ({ children }: { children: string }) => (
    <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all rounded-[12px] border border-hairline bg-bg p-3 text-[11.5px] leading-snug">
      {children}
    </pre>
  );

  return (
    <main className="mx-auto w-full max-w-[860px] space-y-4 px-4 py-8 md:px-6 md:py-12">
      <header>
        <p className="text-[11px] uppercase tracking-[0.2em] text-muted">{t("kicker")}</p>
        <h1 className="mt-1 text-[26px] font-bold tracking-[-0.02em] md:text-[32px]">{t("title")}</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-muted">{t("subtitle")}</p>
      </header>

      <Card title={t("public.title")}>
        <p>{t("public.body")}</p>
        <Code>{`GET ${SITE}/api/public/v1/products?q=tea&limit=24
GET ${SITE}/api/public/v1/products/4006381333931
GET ${SITE}/api/public/v1/products/<slug>?country=AT&locale=${locale}`}</Code>
        {/* Ссылки бренда (ТЗ WPP 23.2, слайс ET): читаются, а не пишутся — сказано здесь,
            а не оставлено на догадку (правило BI «обманка хуже отказа»). */}
        <p>{t("public.socials")}</p>
        {/* Слайс FB: наружу уходит метрика, пересчёт принадлежит экрану — и портал
            говорит это словами, а не оставляет на догадку. */}
        <p>{t("public.units")}</p>
        <p>{t("public.codes")}</p>
        <p>{t("public.groups")}</p>
        <Code>{`GET ${SITE}/api/public/v1/companies/<id>/groups?locale=${locale}`}</Code>
        <p>{t("public.limits", { minute: PUBLIC_PER_MINUTE, hour: PUBLIC_PER_HOUR })}</p>
        <p>{t("public.closed")}</p>
      </Card>

      <Card title={t("keys.title")}>
        <p>{t("keys.body")}</p>
        <ul className="list-disc space-y-1 ps-5">
          {API_SCOPES.map((scope) => (
            <li key={scope}>
              <code className="text-[12px]">{scope}</code> — {t(`keys.scope.${scope}` as never)}
            </li>
          ))}
        </ul>
        <Code>{`GET ${SITE}/api/merchant/v1/sales?from=2026-12-01&to=2026-12-07
GET ${SITE}/api/merchant/v1/summary?from=2026-12-01&to=2026-12-07
GET ${SITE}/api/merchant/v1/events?limit=50
GET ${SITE}/api/merchant/v1/catalogue?format=csv
Authorization: Bearer tri_…`}</Code>
        <p>{t("keys.csv")}</p>
        <p>{t("keys.limits", { hour: API_RATE_PER_HOUR })}</p>
        <p>{t("keys.journal")}</p>
      </Card>

      <Card title={t("write.title")}>
        <p>{t("write.body")}</p>
        <Code>{`PUT    ${SITE}/api/merchant/v1/offers/<slug|id|gtin>
DELETE ${SITE}/api/merchant/v1/offers/<slug|id|gtin>
GET    ${SITE}/api/merchant/v1/stock?product=<ref>
POST   ${SITE}/api/merchant/v1/stock
GET    ${SITE}/api/merchant/v1/seller-access?product=<ref>
POST   ${SITE}/api/merchant/v1/seller-access
Authorization: Bearer tri_…`}</Code>
        <p>{t("write.partial")}</p>
        <Code>{`PUT /api/merchant/v1/offers/4006381333931
{"price": "9.90", "currency": "EUR", "unit": "pcs", "tax_percent": "20"}

POST /api/merchant/v1/stock
{"product": "4006381333931", "kind": "RECEIPT", "warehouse": "<id>",
 "qty": 24, "external_id": "erp-2026-12-08-117"}`}</Code>
        <p>{t("write.idempotency")}</p>
        <p>{t("write.kinds")}</p>
        <p>{t("write.limits")}</p>
        <p>{t("write.passport")}</p>
      </Card>

      <Card title={t("hooks.title")}>
        <p>{t("hooks.body")}</p>
        <ul className="list-disc space-y-1 ps-5">
          {AUTOMATION_EVENTS.map((kind) => (
            <li key={kind}>
              <code className="text-[12px]">{kind}</code>
            </li>
          ))}
        </ul>
        <p>{t("hooks.audience")}</p>
        <p>{t("hooks.noDelivery")}</p>
        <Code>{`X-Trientes-Signature: t=<unix>,v1=hmac_sha256("<t>.<body>")`}</Code>
        <p>{t("hooks.retry")}</p>
      </Card>

      <Card title={t("formats.title")}>
        <p>{t("formats.schema")}</p>
        <p>{t("formats.gs1")}</p>
        <Code>{`${SITE}/01/4006381333931
${SITE}/01/4006381333931/10/LOT42`}</Code>
        <p>{t("formats.gs1Note")}</p>
      </Card>

      <Card title={t("absent.title")}>
        <ul className="list-disc space-y-1 ps-5">
          <li>{t("absent.write")}</li>
          <li>{t("absent.chat")}</li>
          <li>{t("absent.sandbox")}</li>
          <li>{t("absent.dpp")}</li>
          <li>{t("absent.chain")}</li>
          <li>{t("absent.partners")}</li>
          <li>{t("absent.paid")}</li>
        </ul>
      </Card>

      <p className="text-[12.5px] leading-relaxed text-muted">
        {t("contact")}{" "}
        <Link className="underline" href={`/${locale}/for-projects`}>
          {t("contactLink")}
        </Link>
      </p>
    </main>
  );
}
