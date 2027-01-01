import Link from "next/link";
import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireOwner } from "@/lib/authz/guard";
import { AdminNav } from "@/components/admin/nav";
import { ADMIN_BUTTON_SECONDARY, ADMIN_COLUMN } from "@/lib/admin-ui";
import { DirArrow } from "@/components/dir-arrow";
import { readBooksPacks, readBooksProposals } from "@/lib/books/admin";
import { BooksPacks } from "@/components/admin/books-packs";
import { BooksProposals } from "@/components/admin/books-proposals";

export const dynamic = "force-dynamic";

/**
 * Страновые пакеты Trientes Books (слайс KM): подсказки, которые сервис учёта даёт
 * организациям страны, с источником у каждой. Правит владелец платформы; организация
 * любое значение заменяет своим в панели учёта.
 */
export default async function AdminBooksPacksPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ c?: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await requireOwner()).ok) redirect(`/${locale}/admin`);
  const { c } = await searchParams;
  const t = await getTranslations("admin.booksPacks");
  const tk = await getTranslations("common");
  const tt = await getTranslations("admin.tabs");
  const [view, proposals] = await Promise.all([readBooksPacks(), readBooksProposals()]);
  const country = /^[A-Za-z]{2}$/.test(c ?? "") ? c!.toUpperCase() : "AT";

  return (
    <>
      <AdminNav locale={locale} active="countryProfiles" />
      <div className={ADMIN_COLUMN}>
        <header className="mb-8">
          <div className="num text-[11px] uppercase tracking-[0.3em] text-muted mb-3">{tk("kicker.admin")}</div>
          <h1 className="text-[32px] md:text-[40px] font-bold tracking-[-0.03em] mb-2">{t("title")}</h1>
          <p className="text-muted">{t("subtitle")}</p>
        </header>
        {view && proposals ? <BooksProposals proposals={proposals} params={view.params} locale={locale} /> : null}
        {view ? <BooksPacks view={view} country={country} locale={locale} /> : <p className="text-muted">{t("notConfigured")}</p>}
        <p className="mt-8"><Link className={ADMIN_BUTTON_SECONDARY} href={`/${locale}/admin/country-profiles`}><DirArrow back /> {tt("countryProfiles")}</Link></p>
      </div>
    </>
  );
}
