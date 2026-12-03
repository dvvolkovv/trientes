import Link from "next/link";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { listOrders } from "@/lib/orders/read";

export const dynamic = "force-dynamic";

/**
 * Заказы услуг (слайс DE) — одна страница на обе стороны.
 *
 * Кто я в заказе, считается из самого заказа, а не выбирается в адресе: «мои
 * вызовы» и «мои работы» были бы двумя копиями одного экрана, которые
 * разошлись бы по виду (решение DB о нитке разговора).
 */
export default async function OrdersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/orders");
  const t = await getTranslations();
  const format = await getFormatter();
  const rows = await listOrders(user.id);

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={t("serviceOrder.listTitle")}
      backLabel={t("cabinet.hub.back")}
    >
      {rows.length === 0 ? (
        <div className="space-y-3">
          <p className="text-[13px] text-muted">{t("serviceOrder.none")}</p>
          <Link
            href={`/${locale}/pro`}
            className="flex h-12 items-center justify-center rounded-[14px] border border-hairline bg-card-alt px-4 text-sm font-semibold transition-colors hover:border-accent/60"
          >
            {t("proDirectory.title")}
          </Link>
        </div>
      ) : (
        <div className="grid gap-2">
          {rows.map((row) => (
            <Link
              key={row.id}
              href={`/${locale}/cabinet/orders/${row.id}`}
              className="rounded-[18px] border border-hairline bg-card px-4 py-3 transition-colors hover:border-accent/60"
            >
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="num text-[12px] text-muted">#{row.number}</span>
                <span className="text-[14px] font-semibold [overflow-wrap:anywhere]">{row.title}</span>
              </div>
              <div className="mt-1 text-[12.5px] text-muted [overflow-wrap:anywhere]">
                {t(`serviceOrder.status.${row.status}`)}
                {" · "}
                {t(`serviceOrder.sideOther.${row.side}`, {
                  who: row.otherName || row.otherUsername,
                })}
                {row.companyName ? ` · ${row.companyName}` : ""}
              </div>
              <div className="num mt-1 text-[11px] text-muted">
                {format.dateTime(row.createdAt, { dateStyle: "medium" })}
                {row.agreedTotal !== null && row.currency
                  ? ` · ${row.agreedTotal.toFixed(2)} ${row.currency}`
                  : ""}
                {row.score !== null ? ` · ${row.score}%` : ""}
              </div>
            </Link>
          ))}
        </div>
      )}
    </CabinetSectionShell>
  );
}
