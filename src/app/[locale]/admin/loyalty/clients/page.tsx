import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { requireOwner } from "@/lib/authz/guard";
import { AdminNav } from "@/components/admin/nav";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { LoyaltyTabs } from "@/components/admin/loyalty-tabs";
import { readLoyaltyClients } from "@/lib/loyalty/admin-read";
import { readLoyaltyLevels, readLoyaltyProgram } from "@/lib/loyalty/program";
import { isNativeLevelKey } from "@/lib/loyalty/levels";

export const dynamic = "force-dynamic";

/**
 * Клиенты программы (слайс IE). Человек попадает сюда, **привязав чек** (CK): списка
 * «всех людей сети» у программы нет по построению, и продавец чужой логин не набирает.
 *
 * Оборот — только в валюте программы; чеки в других валютах названы числом (правило BK).
 */
export default async function AdminLoyaltyClientsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await requireOwner()).ok) redirect(`/${locale}/admin`);

  const t = await getTranslations("admin.loyalty");
  const tl = await getTranslations("loyalty.levels");
  const format = await getFormatter();

  const program = await readLoyaltyProgram();
  const tiers = await readLoyaltyLevels();
  const clients = await readLoyaltyClients(program, tiers);

  const money = (v: number) => {
    try {
      return format.number(v, { style: "currency", currency: program.currency, maximumFractionDigits: 2 });
    } catch {
      return `${v} ${program.currency}`;
    }
  };
  const levelName = (key: string, title: string | null) =>
    title?.trim() ? title : isNativeLevelKey(key) ? tl(`names.${key}`) : key;

  return (
    <>
      <AdminNav locale={locale} active="loyalty" />
      <div className={ADMIN_COLUMN}>
        <h1 className="text-xl font-semibold mb-1">{t("title")}</h1>
        <p className="text-sm text-muted mb-4">{t("clients.hint")}</p>
        <LoyaltyTabs locale={locale} active="clients" />

        {clients.length === 0 ? (
          <p className="text-sm text-muted mt-5">{t("clients.empty")}</p>
        ) : (
          <div className="overflow-x-auto border border-hairline rounded-md mt-5">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[11px] uppercase tracking-wide text-muted">
                  <th className="text-start p-2.5">{t("clients.client")}</th>
                  <th className="text-start p-2.5">{t("clients.level")}</th>
                  <th className="text-end p-2.5">{t("clients.turnover")}</th>
                  <th className="text-end p-2.5">{t("clients.receipts")}</th>
                </tr>
              </thead>
              <tbody>
                {clients.map((c) => (
                  <tr key={c.userId} className="border-t border-hairline">
                    <td className="p-2.5 num break-words">@{c.username}</td>
                    <td className="p-2.5">{levelName(c.levelKey, c.levelTitle)}</td>
                    <td className="p-2.5 text-end num whitespace-nowrap">
                      {c.measured ? money(c.turnover ?? 0) : <span className="text-muted">{t("clients.notMeasured")}</span>}
                    </td>
                    <td className="p-2.5 text-end num">
                      {c.receipts}
                      {c.otherCurrencyReceipts > 0 ? <span className="text-muted"> (+{c.otherCurrencyReceipts})</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
