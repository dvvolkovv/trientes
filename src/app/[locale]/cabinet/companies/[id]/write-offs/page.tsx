import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { getViewerCompanyById, canSeeSection } from "@/lib/business";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { readWriteOffs, type WriteOffRow } from "@/lib/warehouse/write-off-read";

export const dynamic = "force-dynamic";

/** Акты списания предприятия (слайс JQ): сверху ждущие утверждения, ниже недавние. */
export default async function WriteOffsPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("writeOffs");
  const tw = await getTranslations("warehouses");
  const format = await getFormatter();
  const { userId, company, permissions, pointScope } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "warehouses")) notFound();

  const rows = await readWriteOffs(company.id, { scope: pointScope, take: 100 });
  const pending = rows.filter((r) => r.status === "PENDING");
  const rest = rows.filter((r) => r.status !== "PENDING");
  const href = (r: WriteOffRow) => `/${locale}/cabinet/companies/${company.id}/write-offs/${r.id}`;
  const money = (r: WriteOffRow) =>
    r.value === null || !r.currency
      ? t("valueUnknown")
      : format.number(r.value, { style: "currency", currency: r.currency });

  const Row = ({ r }: { r: WriteOffRow }) => (
    <li className="border border-hairline rounded-lg p-3 min-w-0">
      <Link href={href(r)} className="block min-w-0">
        <div className="flex items-start justify-between gap-3 min-w-0">
          <span className="min-w-0">
            <span className="block font-medium [overflow-wrap:anywhere]">
              {t("rowTitle", { number: r.number, name: r.productName })}
            </span>
            <span className="block text-[12px] text-muted [overflow-wrap:anywhere]">
              {tw(`writeOff.reason.${r.reason}`)} · {r.warehouseName ?? "—"} ·{" "}
              {format.dateTime(r.createdAt, { day: "numeric", month: "short", year: "numeric" })}
            </span>
          </span>
          <span className="text-end shrink-0">
            <span className="num block font-semibold">{r.qty}</span>
            <span className="block text-[12px] text-muted">{money(r)}</span>
          </span>
        </div>
        <span
          className={`inline-block mt-2 text-[12px] ${
            r.status === "PENDING" ? "text-amber-500" : r.status === "REJECTED" ? "text-muted" : "text-up"
          }`}
        >
          {t(`status.${r.status}`)}
        </span>
      </Link>
    </li>
  );

  return (
    <main className="max-w-[900px] mx-auto px-4 md:px-12 py-10">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="text-xs text-muted mb-6">
        <Link href={`/${locale}/cabinet/companies/${company.id}`} className="hover:text-foreground">
          {company.displayName}
        </Link>
        <span className="mx-2">/</span>
        <Link href={`/${locale}/cabinet/companies/${company.id}/warehouses`} className="hover:text-foreground">
          {tw("title")}
        </Link>
        <span className="mx-2">/</span>
        <span>{t("title")}</span>
      </nav>

      <header className="mb-6">
        <h1 className="text-[28px] font-bold tracking-[-0.02em] mb-1">{t("title")}</h1>
        <p className="text-muted text-sm">{t("subtitle")}</p>
      </header>

      <section className="mb-8">
        <h2 className="text-[13px] uppercase tracking-[0.14em] text-muted mb-3">{t("pendingTitle")}</h2>
        {pending.length === 0 ? (
          <p className="text-sm text-muted">{t("pendingEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {pending.map((r) => (
              <Row key={r.id} r={r} />
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="text-[13px] uppercase tracking-[0.14em] text-muted mb-3">{t("recentTitle")}</h2>
        {rest.length === 0 ? (
          <p className="text-sm text-muted">{t("recentEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rest.map((r) => (
              <Row key={r.id} r={r} />
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
