import Link from "next/link";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { readBuyerPriceRequests } from "@/lib/products/retail-price";
import { replyOverdue } from "@/lib/products/price-modes";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * «Мои заявки о цене» (ТЗ WPP 19.1, слайс ER). Решённые видны тоже: согласованная цена —
 * документ со сроком, и человек должен её найти, а не искать в письме.
 */
export default async function MyPriceRequestsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale);
  const t = await getTranslations("priceRequests");
  const rows = await readBuyerPriceRequests(user.id);
  const now = new Date();

  const money = (value: number, currency: string) => {
    try {
      return new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency }).format(value);
    } catch {
      return `${value} ${currency}`;
    }
  };
  const day = (at: Date) => new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", year: "numeric" }).format(at);

  return (
    <CabinetSectionShell locale={locale} kicker={t("kicker")} title={t("title")} backLabel={t("back")}>
      <p className="mb-4 text-[13px] text-muted">{t("subtitle")}</p>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-hairline p-4 text-sm text-muted">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.id} className="rounded-lg border border-hairline p-4">
              <Link href={`/${locale}/cabinet/price-requests/${r.id}`} className="text-sm font-medium hover:text-accent">
                {r.productName}
              </Link>
              <p className="mt-1 text-[12.5px] text-muted">
                {t("seller", { name: r.sellerName })} · {t(`status.${r.status}`)}
                {r.qty !== null ? <span className="num"> · {t("qtyShort", { qty: r.qty })}</span> : null}
              </p>
              {r.agreedPrice !== null && r.agreedCurrency ? (
                <p className="num mt-1 text-[13px] text-accent">
                  {t("agreed", { price: money(r.agreedPrice, r.agreedCurrency) })}
                  {r.agreedUntil ? ` · ${t("agreedUntil", { date: day(r.agreedUntil) })}` : null}
                </p>
              ) : null}
              {/* Срок ответа продавца прошёл — говорим это словами, но заявку не
                  закрываем: автозакрытие убило бы живой разговор (разборы EA и EF). */}
              {r.status === "OPEN" && replyOverdue(r.replyBy, now) ? (
                <p className="mt-1 text-[12px] text-muted">{t("overdue")}</p>
              ) : null}
              {r.status === "REJECTED" && r.decisionReason ? (
                <p className="mt-1 text-[12px] text-muted">{t("rejected", { reason: r.decisionReason })}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </CabinetSectionShell>
  );
}
