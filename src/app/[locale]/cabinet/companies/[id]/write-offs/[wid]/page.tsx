import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { getViewerCompanyById, canSeeSection, canEditSection } from "@/lib/business";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { readWriteOff } from "@/lib/warehouse/write-off-read";
import { decisionAllowed } from "@/lib/warehouse/write-off";
import { eligibleDeciders } from "@/lib/warehouse/write-off-write";
import { WriteOffDecision } from "@/components/warehouse/write-off-decision";
import { PrintButton } from "@/components/warehouse/print-button";

export const dynamic = "force-dynamic";

/**
 * Акт списания (слайс JQ). Страница свёрстана под печать: акт подписывают на бумаге и
 * кладут к документам склада. PDF своим кодом не делаем — решение HC.
 */
export default async function WriteOffPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; wid: string }>;
}) {
  const { locale, id, wid } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("writeOffs");
  const tw = await getTranslations("warehouses");
  const tu = await getTranslations("products.stock.unit");
  const format = await getFormatter();
  const { userId, company, role, permissions, pointScope } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "warehouses")) notFound();
  const act = await readWriteOff(company.id, wid, pointScope);
  if (!act) notFound();

  let decide: { ok: true; sole: boolean } | { ok: false; reason: string } = { ok: false, reason: "decided" };
  if (act.status === "PENDING") {
    const others = (await eligibleDeciders(company.id, act.pointId, act.authorId ?? userId)).filter((u) => u !== userId);
    decide = decisionAllowed({
      deciderId: userId,
      authorId: act.authorId,
      deciderCanEdit: canEditSection(permissions, "warehouses"),
      deciderIsOwner: role === "OWNER",
      otherEligible: others.length,
    });
  }

  const date = (d: Date) => format.dateTime(d, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const money = (v: number | null) =>
    v === null || !act.currency ? t("valueUnknown") : format.number(v, { style: "currency", currency: act.currency });
  const row = (label: string, value: React.ReactNode) => (
    <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-1 py-2 border-b border-hairline min-w-0">
      <dt className="text-[12px] uppercase tracking-[0.14em] text-muted">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );

  return (
    <main className="max-w-[760px] mx-auto px-4 md:px-12 py-10">
      <div className="mb-4 print:hidden">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="text-xs text-muted mb-6 print:hidden">
        <Link href={`/${locale}/cabinet/companies/${company.id}/write-offs`} className="hover:text-foreground">
          {t("title")}
        </Link>
        <span className="mx-2">/</span>
        <span>{t("actNumber", { number: act.number })}</span>
      </nav>

      <header className="mb-6">
        <p className="text-[12px] uppercase tracking-[0.14em] text-muted">{company.displayName}</p>
        <h1 className="text-[28px] font-bold tracking-[-0.02em] mb-1">{t("actTitle", { number: act.number })}</h1>
        <p
          className={`text-sm ${act.status === "PENDING" ? "text-amber-500" : act.status === "REJECTED" ? "text-muted" : "text-up"}`}
        >
          {t(`status.${act.status}`)}
        </p>
      </header>

      <dl className="mb-6">
        {row(t("field.product"), act.productName)}
        {row(t("field.place"), act.warehouseName ?? "—")}
        {act.lotCode || act.lotExpiresAt
          ? row(
              t("field.lot"),
              `${act.lotCode ?? "—"}${act.lotExpiresAt ? ` · ${format.dateTime(act.lotExpiresAt, { day: "numeric", month: "short", year: "numeric" })}` : ""}`,
            )
          : null}
        {row(t("field.qty"), <span className="num">{act.qty}{act.unit ? ` ${tu.has(act.unit) ? tu(act.unit) : act.unit}` : ""}</span>)}
        {row(t("field.reason"), tw(`writeOff.reason.${act.reason}`))}
        {act.supplierName ? row(t("field.supplier"), act.supplierName) : null}
        {act.reasonNote ? row(t("field.note"), act.reasonNote) : null}
        {row(
          t("field.cost"),
          act.unitCost === null || !act.currency
            ? t("valueUnknown")
            : t("costLine", {
                unit: format.number(act.unitCost, { style: "currency", currency: act.currency }),
                total: money(act.value),
              }),
        )}
        {row(t("field.author"), `${act.authorName ?? t("removed")} · ${date(act.createdAt)}`)}
        {act.decidedAt && act.status !== "PENDING"
          ? row(
              t(act.status === "REJECTED" ? "field.rejectedBy" : "field.approvedBy"),
              act.deciderName
                ? `${act.deciderName} · ${date(act.decidedAt)}${act.soleSignOff ? ` · ${t("sole")}` : ""}`
                : t("autoApproved"),
            )
          : null}
        {act.decisionNote ? row(t("field.decisionNote"), act.decisionNote) : null}
      </dl>

      {act.photoUrls.length > 0 ? (
        <section className="mb-6 space-y-2">
          <h2 className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("field.photos")}</h2>
          <ul className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {act.photoUrls.map((url, i) => (
              <li key={url} className="min-w-0">
                <a href={url} target="_blank" rel="noopener" className="block">
                  {/* eslint-disable-next-line @next/next/no-img-element -- приватный файл, отдаёт маршрут с проверкой права */}
                  <img
                    src={url}
                    alt={t("photoAlt", { n: i + 1 })}
                    className="w-full aspect-square object-cover rounded-md border border-hairline"
                  />
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {act.status === "PENDING" ? (
        <section className="space-y-3 print:hidden">
          <p className="text-sm text-muted">{t(`hold.${act.holdReason ?? "over_limit"}`)}</p>
          <p className="text-sm text-muted">{t("quarantineNote")}</p>
          {decide.ok ? (
            <WriteOffDecision companyId={company.id} writeOffId={act.id} sole={decide.sole} />
          ) : (
            <p className="text-sm">{t(`cannotDecide.${decide.reason === "own_write_off" ? "own" : "rights"}`)}</p>
          )}
        </section>
      ) : act.status === "REJECTED" ? (
        <p className="text-sm text-muted print:hidden">{t("rejectedNote")}</p>
      ) : (
        <p className="text-sm text-muted print:hidden">
          {t(act.reason === "return_supplier" ? "doneSupplier" : "doneLoss")}
        </p>
      )}

      <div className="hidden print:grid grid-cols-2 gap-8 mt-16 text-sm">
        <div className="border-t border-current pt-2">{t("signAuthor")}</div>
        <div className="border-t border-current pt-2">{t("signApprover")}</div>
      </div>

      <div className="mt-8 print:hidden">
        <PrintButton label={t("print")} />
      </div>
    </main>
  );
}
