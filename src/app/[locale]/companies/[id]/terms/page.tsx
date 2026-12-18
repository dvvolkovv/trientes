import Link from "next/link";
import { notFound } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { readCurrentTerms, readTermsVersion } from "@/lib/terms/read";
import { ADMIN_COLUMN } from "@/lib/admin-ui";

export const dynamic = "force-dynamic";

/**
 * Опубликованные правила продажи предприятия — документ с версией и датой.
 *
 * Выключателем публичности (BW) **не гасится**: выключатель убирает строку о
 * возврате с витрины, а документ, который покупатель принял при оплате, обязан
 * оставаться читаемым — иначе принятое обещание исчезает по нажатию продавца.
 * У непубликованных правил страницы нет вовсе (404).
 *
 * PDF своим кодом не делаем: страница свёрстана под печать, и браузер сохраняет
 * её сам (поднимать Chromium на запрос покупателя — своя дыра и своя память).
 */
export default async function CompanyTermsPublicPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ v?: string }>;
}) {
  const { locale, id } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("companyTerms");

  const company = await prisma.company.findFirst({
    where: { id, ...PUBLIC_COMPANY },
    select: { id: true, displayName: true, legalName: true, country: true },
  });
  if (!company) notFound();

  const asked = Number.parseInt(sp.v ?? "", 10);
  const doc = Number.isFinite(asked) && asked > 0
    ? await readTermsVersion(company.id, asked)
    : await readCurrentTerms(company.id);
  if (!doc) notFound();

  const date = doc.publishedAt.toISOString().slice(0, 10);

  return (
    <main className={`${ADMIN_COLUMN} py-10 md:py-14 max-w-[760px]`}>
      <Link href={`/${locale}/companies/${company.id}`} className="text-[13px] text-muted underline">
        {company.displayName}
      </Link>
      <h1 className="text-[22px] font-semibold mt-2">{t("title")}</h1>
      <p className="text-[13px] text-muted mt-1">
        {t("meta", { version: doc.version, date })}
      </p>
      <p className="text-[12px] text-muted mt-1">
        {t("language", { language: doc.language.toUpperCase() })}
      </p>
      <p className="text-[12px] text-muted mt-1">{t("legal", { name: company.legalName })}</p>

      <section className="mt-8">
        <h2 className="text-[15px] font-semibold">{t("returns.heading")}</h2>
        {doc.snapshot.returnDays !== null ? (
          <p className="text-[14px] mt-1">{t("returns.days", { days: doc.snapshot.returnDays })}</p>
        ) : null}
        {doc.snapshot.returnPolicy ? (
          <p className="text-[14px] mt-2 whitespace-pre-wrap">{doc.snapshot.returnPolicy}</p>
        ) : null}
        {doc.snapshot.returnDays === null && !doc.snapshot.returnPolicy ? (
          <p className="text-[14px] mt-1 text-muted">{t("returns.none")}</p>
        ) : null}
      </section>

      {doc.snapshot.items.map((item, i) => (
        <section className="mt-6" key={`${item.key}-${i}`}>
          <h2 className="text-[15px] font-semibold">
            {item.key === "custom" ? item.title : t(`item.${item.key}`)}
          </h2>
          <p className="text-[14px] mt-1 whitespace-pre-wrap">{item.text}</p>
        </section>
      ))}

      <p className="text-[12px] text-muted mt-10">{t("note")}</p>
    </main>
  );
}
