import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { readHeldCertificates } from "@/lib/certificates/read";
import { AddCertificateForm } from "@/components/certificates/add-form";
import { CertificateRowView } from "@/components/certificates/cert-row";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ADMIN_COLUMN } from "@/lib/admin-ui";

export const dynamic = "force-dynamic";

/**
 * «Мои сертификаты» (слайс IU): остаток, срок и история списаний. Предъявитель — код: им
 * платят в кассе, кабинет только показывает остаток.
 */
export default async function MyCertificatesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ code?: string }>;
}) {
  const { locale } = await params;
  const { code } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("myCertificates");
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  const here = `/${locale}/cabinet/certificates${code ? `?code=${encodeURIComponent(code)}` : ""}`;
  if (!userId) redirect(`/${locale}/login?next=${encodeURIComponent(here)}`);

  const certs = await readHeldCertificates(userId);

  return (
    <main className={`${ADMIN_COLUMN} max-w-[720px] py-10`}>
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <header className="mb-6">
        <h1 className="mb-1 text-[28px] font-bold tracking-[-0.02em]">{t("title")}</h1>
        <p className="text-sm text-muted">{t("subtitle")}</p>
      </header>
      <section className="mb-8 rounded-[18px] border border-hairline bg-card p-4">
        <h2 className="mb-2 text-xs uppercase tracking-[0.2em] text-muted">{t("addTitle")}</h2>
        <AddCertificateForm initialCode={(code ?? "").slice(0, 40)} />
      </section>
      {certs.length === 0 ? (
        <p className="text-sm text-muted">{t("empty")}</p>
      ) : (
        <ul className="space-y-3">
          {certs.map((c) => (
            <CertificateRowView
              key={c.id}
              cert={c}
              locale={locale}
              title={t("rowTitle", { company: c.companyName, number: c.number })}
              showIssuedTo={false}
            />
          ))}
        </ul>
      )}
      <p className="mt-6 text-[11.5px] leading-snug text-muted">{t("note")}</p>
    </main>
  );
}
