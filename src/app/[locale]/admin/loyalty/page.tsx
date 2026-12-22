import { redirect } from "next/navigation";
import Link from "next/link";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { requireOwner } from "@/lib/authz/guard";
import { AdminNav } from "@/components/admin/nav";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { prisma } from "@/lib/prisma";
import { readLoyaltyLevels, readLoyaltyProgram } from "@/lib/loyalty/program";
import { countByLevel, readLoyaltyClients, readLoyaltySellers, readLoyaltySummary } from "@/lib/loyalty/admin-read";
import { isNativeLevelKey } from "@/lib/loyalty/levels";
import { LoyaltyProgramForm } from "@/components/admin/loyalty-program-form";
import { LoyaltyLevelsEditor } from "@/components/admin/loyalty-levels";
import { LoyaltyTabs } from "@/components/admin/loyalty-tabs";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";

export const dynamic = "force-dynamic";

/**
 * Админка программы лояльности (слайс IE). Экран владельца: правка лестницы меняет
 * уровень у всей сети разом — управление системой, а не работа по заявке (AS, DX, EP).
 */
export default async function AdminLoyaltyPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await requireOwner()).ok) redirect(`/${locale}/admin`);

  const t = await getTranslations("admin.loyalty");
  const tl = await getTranslations("loyalty.levels");
  const format = await getFormatter();

  const [program, tiers, stored] = await Promise.all([
    readLoyaltyProgram(),
    readLoyaltyLevels(),
    prisma.loyaltyLevel.count(),
  ]);
  const [summary, sellers, clients] = await Promise.all([
    readLoyaltySummary(program),
    readLoyaltySellers(),
    readLoyaltyClients(program, tiers),
  ]);
  const counts = countByLevel(clients);

  const money = (v: number) => {
    try {
      return format.number(v, { style: "currency", currency: program.currency, maximumFractionDigits: 2 });
    } catch {
      return `${v} ${program.currency}`;
    }
  };
  const levelName = (key: string, title: string | null) =>
    title?.trim() ? title : isNativeLevelKey(key) ? tl(`names.${key}`) : key;

  const tiles = [
    { label: t("summary.receipts"), value: String(summary.receipts), hint: t("summary.window", { days: program.turnoverDays }) },
    { label: t("summary.turnover", { currency: program.currency }), value: money(summary.turnover), hint: summary.otherCurrencyReceipts > 0 ? t("summary.otherCurrency") + `: ${summary.otherCurrencyReceipts}` : "" },
    { label: t("summary.cashback"), value: money(summary.cashback), hint: "" },
    { label: t("summary.clients"), value: String(summary.buyers), hint: "" },
    { label: t("summary.sellers"), value: String(summary.sellersWithRate), hint: "" },
  ];

  return (
    <>
      <AdminNav locale={locale} active="loyalty" />
      <div className={ADMIN_COLUMN}>
        <h1 className="text-xl font-semibold mb-1">{t("title")}</h1>
        <p className="text-sm text-muted mb-4">{t("subtitle")}</p>
        <p className="text-xs text-muted border-s-2 border-hairline ps-3 mb-5">{t("notCredited")}</p>

        <LoyaltyTabs locale={locale} active="overview" />

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 my-5">
          {tiles.map((tile) => (
            <div key={tile.label} className="border border-hairline rounded-md p-3 min-w-0">
              <p className="text-[11px] uppercase tracking-wide text-muted">{tile.label}</p>
              <p className="num text-xl font-semibold mt-1 break-words">{tile.value}</p>
              {tile.hint ? <p className="text-[11px] text-muted mt-1 break-words">{tile.hint}</p> : null}
            </div>
          ))}
        </div>

        <LoyaltyProgramForm
          currency={program.currency}
          days={program.turnoverDays}
          currencies={[...OFFER_CURRENCIES]}
        />

        <LoyaltyLevelsEditor
          tiers={tiers.map((l) => ({
            key: l.key,
            title: l.title ?? null,
            name: levelName(l.key, l.title ?? null),
            minTurnover: l.minTurnover,
            bonusPercent: l.bonusPercent,
            native: isNativeLevelKey(l.key),
            clients: counts[l.key] ?? 0,
          }))}
          currency={program.currency}
          fromCode={stored === 0}
        />

        <section className="mt-8">
          <h2 className="text-base font-semibold mb-1">{t("sellers.heading")}</h2>
          <p className="text-xs text-muted mb-3">{t("sellers.hint")}</p>
          {sellers.length === 0 ? (
            <p className="text-sm text-muted">{t("sellers.empty")}</p>
          ) : (
            <div className="overflow-x-auto border border-hairline rounded-md">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wide text-muted">
                    <th className="text-start p-2.5">{t("sellers.company")}</th>
                    <th className="text-end p-2.5">{t("sellers.base")}</th>
                    <th className="text-end p-2.5">{t("sellers.categories")}</th>
                    <th className="text-end p-2.5">{t("sellers.best")}</th>
                  </tr>
                </thead>
                <tbody>
                  {sellers.map((s) => (
                    <tr key={s.id} className="border-t border-hairline">
                      <td className="p-2.5 min-w-0">
                        <Link href={`/${locale}/admin/companies/${s.id}`} className="underline break-words">
                          {s.name}
                        </Link>
                      </td>
                      <td className="p-2.5 text-end num">{s.base === null ? "—" : `${s.base}%`}</td>
                      <td className="p-2.5 text-end num">{s.categories || "—"}</td>
                      <td className="p-2.5 text-end num">{s.best === null ? "—" : `${s.best}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
