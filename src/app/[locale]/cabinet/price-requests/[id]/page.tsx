import { notFound } from "next/navigation";
import Link from "next/link";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { readRetailRequest, retailMoves } from "@/lib/products/retail-price";
import { replyOverdue } from "@/lib/products/price-modes";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { PriceRequestTools } from "@/components/product/price-request-tools";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Одна заявка о цене глазами покупателя (слайс ER). Раунды — журнал торга: строки не
 * правятся и не удаляются, по ним читается, кто что предлагал (правило EQ).
 */
export default async function PriceRequestPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale);
  const t = await getTranslations("priceRequests");
  const request = await readRetailRequest(id);
  // Чужая заявка — 404, а не «нет права»: иначе имя продавца и товар светились бы тому,
  // кого торг не касается (правило DH о чужом черновике).
  if (!request || request.buyerUserId !== user.id) notFound();
  const moves = retailMoves(request, "BUYER");
  const now = new Date();

  const money = (value: number, currency: string) => {
    try {
      return new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency }).format(value);
    } catch {
      return `${value} ${currency}`;
    }
  };
  const stamp = (at: Date) =>
    new Intl.DateTimeFormat(intlLocale(locale), {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(at);
  const day = (at: Date) =>
    new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", year: "numeric" }).format(at);

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("kicker")}
      title={request.productName}
      backLabel={t("back")}
      backHref={`/${locale}/cabinet/price-requests`}
    >
      <p className="text-[13px] text-muted">
        {t("seller", { name: request.sellerName })} · {t(`status.${request.status}`)}
      </p>
      <p className="mt-1 text-[12.5px]">
        <Link href={`/${locale}/product/${request.productSlug}`} className="text-accent">
          {t("openProduct")}
        </Link>
      </p>

      {request.agreedPrice !== null && request.agreedCurrency ? (
        <div className="mt-4 rounded-lg border border-accent/40 bg-accent/5 p-3">
          <p className="num text-[15px] font-semibold">
            {t("agreed", { price: money(request.agreedPrice, request.agreedCurrency) })}
          </p>
          {request.agreedQty !== null ? (
            <p className="num text-[12.5px] text-muted">{t("qtyShort", { qty: request.agreedQty })}</p>
          ) : null}
          {request.agreedUntil ? (
            <p className="text-[12.5px] text-muted">{t("agreedUntil", { date: day(request.agreedUntil) })}</p>
          ) : null}
          {/* Платежа по позиции нет ни одного: согласованная цена это документ, а не
              оплата, и кассир продаёт по ней рукой (решения CK и DS). */}
          <p className="mt-1 text-[11.5px] leading-snug text-muted">{t("agreedNote")}</p>
        </div>
      ) : null}

      {request.status === "OPEN" && replyOverdue(request.replyBy, now) ? (
        <p className="mt-3 text-[12.5px] text-muted">{t("overdue")}</p>
      ) : null}
      {request.status === "REJECTED" && request.decisionReason ? (
        <p className="mt-3 text-[12.5px] text-muted">{t("rejected", { reason: request.decisionReason })}</p>
      ) : null}

      <h2 className="mt-6 text-xs uppercase tracking-[0.2em] text-muted">{t("rounds")}</h2>
      <ul className="mt-2 flex flex-col gap-2">
        {request.rounds.map((r) => (
          <li key={r.id} className="rounded-lg border border-hairline p-3">
            <p className="text-[12px] text-muted">
              {r.side === "BUYER" ? t("sideBuyer") : t("sideSeller")} · <span className="num">{stamp(r.createdAt)}</span>
            </p>
            {r.price !== null && r.currency ? (
              <p className="num mt-0.5 text-[14px] font-medium">{money(r.price, r.currency)}</p>
            ) : null}
            {r.qty !== null ? <p className="num text-[12.5px] text-muted">{t("qtyShort", { qty: r.qty })}</p> : null}
            {r.note ? <p className="mt-1 whitespace-pre-line text-[13px]">{r.note}</p> : null}
          </li>
        ))}
      </ul>

      <PriceRequestTools
        requestId={request.id}
        side="BUYER"
        companyId={null}
        currency={request.rounds.find((r) => r.currency)?.currency ?? "EUR"}
        moves={moves}
      />
    </CabinetSectionShell>
  );
}
