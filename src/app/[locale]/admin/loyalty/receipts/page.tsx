import { redirect } from "next/navigation";
import Link from "next/link";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { requireOwner } from "@/lib/authz/guard";
import { AdminNav } from "@/components/admin/nav";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { LoyaltyTabs } from "@/components/admin/loyalty-tabs";
import { RECEIPTS_LIMIT, readNetworkReceipts } from "@/lib/loyalty/admin-read";

export const dynamic = "force-dynamic";

/**
 * Реестр чеков сети (слайс IE, ТЗ: «единый источник правды и для покупателя, и для
 * продавца»). До него чек было видно только внутри кабинета его продавца.
 *
 * Суммы печатаются в валюте **самого чека**: валюта у чека одна (CK), и приводить их к
 * одной значило бы складывать несложимое (CL, EI).
 */
export default async function AdminLoyaltyReceiptsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await requireOwner()).ok) redirect(`/${locale}/admin`);

  const t = await getTranslations("admin.loyalty");
  const format = await getFormatter();
  const rows = await readNetworkReceipts();

  const money = (v: number, currency: string) => {
    try {
      return format.number(v, { style: "currency", currency, maximumFractionDigits: 2 });
    } catch {
      return `${v} ${currency}`;
    }
  };

  return (
    <>
      <AdminNav locale={locale} active="loyalty" />
      <div className={ADMIN_COLUMN}>
        <h1 className="text-xl font-semibold mb-1">{t("title")}</h1>
        <p className="text-sm text-muted mb-4">{t("receipts.heading")}</p>
        <LoyaltyTabs locale={locale} active="receipts" />

        {rows.length === 0 ? (
          <p className="text-sm text-muted mt-5">{t("receipts.empty")}</p>
        ) : (
          <>
            <div className="overflow-x-auto border border-hairline rounded-md mt-5">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wide text-muted">
                    <th className="text-start p-2.5">{t("receipts.number")}</th>
                    <th className="text-start p-2.5">{t("receipts.date")}</th>
                    <th className="text-start p-2.5">{t("receipts.seller")}</th>
                    <th className="text-start p-2.5">{t("receipts.buyer")}</th>
                    <th className="text-end p-2.5">{t("receipts.total")}</th>
                    <th className="text-end p-2.5">{t("receipts.cashback")}</th>
                    <th className="text-end p-2.5">{t("receipts.status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="border-t border-hairline">
                      <td className="p-2.5 num">#{r.number}</td>
                      <td className="p-2.5 num whitespace-nowrap">
                        {format.dateTime(new Date(r.createdAt), { dateStyle: "short", timeStyle: "short" })}
                      </td>
                      <td className="p-2.5 min-w-0">
                        <Link href={`/${locale}/admin/companies/${r.companyId}`} className="underline break-words">
                          {r.company}
                        </Link>
                      </td>
                      <td className="p-2.5 num">{r.buyer ? `@${r.buyer}` : <span className="text-muted">{t("receipts.notClaimed")}</span>}</td>
                      <td className="p-2.5 text-end num whitespace-nowrap">{money(r.total, r.currency)}</td>
                      <td className="p-2.5 text-end num whitespace-nowrap">
                        {r.cashback > 0 ? money(r.cashback, r.currency) : "—"}
                      </td>
                      <td className="p-2.5 text-end text-[12px]">
                        {r.cancelled ? t("receipts.cancelled") : t("receipts.completed")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted mt-3">{t("receipts.more", { count: Math.min(rows.length, RECEIPTS_LIMIT) })}</p>
          </>
        )}
      </div>
    </>
  );
}
