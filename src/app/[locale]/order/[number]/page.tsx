import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import { ADMIN_BUTTON, ADMIN_COLUMN } from "@/lib/admin-ui";
import { CARD_PANEL } from "@/lib/company-card-ui";
import { readOwnerKey } from "@/lib/shop-orders/owner";
import { readOrder } from "@/lib/shop-orders/store";
import { OrderStatus } from "@/components/product/order-status";

export const dynamic = "force-dynamic";

/**
 * Заказ покупателя (слайс FU).
 *
 * Страницу видит **только владелец заказа** — та сессия или кука, что его завела: в ней
 * товар, сумма и состояние платежа. Чужому и несуществующему номеру отвечаем одинаково
 * (404): знать, что номер занят, незачем. Поэтому же `noindex`.
 *
 * Это не билет (DI) и не копия чека (CK): те — предъявители, их показывают с экрана. За
 * заказ платят, и ссылка-предъявитель на платёжное состояние была бы лишней дверью.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function OrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; number: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale, number } = await params;
  const query = await searchParams;
  setRequestLocale(locale);
  const [t, format, ownerKey] = await Promise.all([
    getTranslations("products.order"),
    getFormatter(),
    readOwnerKey(),
  ]);
  const order = await readOrder(number, ownerKey);
  if (!order) notFound();

  const money = (() => {
    const unit = order.unit;
    if (!unit) return order.amount;
    if (unit.kind === "coin") return `${order.amount} ${unit.symbol}`;
    const currency = unit.kind === "usd" ? "USD" : unit.currency;
    try {
      return format.number(Number(order.amount), { style: "currency", currency });
    } catch {
      return `${order.amount} ${currency}`;
    }
  })();

  const done = order.status === "PAID";
  const dead = order.status === "EXPIRED" || order.status === "REFUNDED";

  return (
    <div className={ADMIN_COLUMN}>
      <h1 className="mb-1 text-[22px] font-bold leading-tight">{t("title")}</h1>
      <p className="num mb-4 text-[13px] text-muted">{order.number}</p>

      <div className={`${CARD_PANEL} mb-4`}>
        <p className="text-[15px] font-semibold leading-snug">{order.productName}</p>
        <p className="mt-1 text-[13px] text-muted">
          {t("seller")}{" "}
          <Link href={`/${locale}/companies/${order.companyId}`} className="text-foreground hover:text-accent">
            {order.companyName}
          </Link>
        </p>
        <p className="num mt-3 text-[24px] font-bold leading-none">{money}</p>
        {order.taxPercent !== null ? (
          <p className="mt-1 text-[12px] text-muted">{t("taxIncluded", { percent: order.taxPercent })}</p>
        ) : null}
        <p className="mt-3 text-[14px]">
          <span className={done ? "text-accent" : dead ? "text-muted" : ""}>{t(`status.${order.status}`)}</span>
        </p>
        {order.paidAt ? (
          <p className="mt-1 text-[12px] text-muted">
            {t("paidAt", {
              at: format.dateTime(order.paidAt, { dateStyle: "medium", timeStyle: "short" }),
            })}
          </p>
        ) : null}
        {order.expiresAt && !done && !dead ? (
          <p className="mt-1 text-[12px] text-muted">
            {t("expiresAt", {
              at: format.dateTime(order.expiresAt, { dateStyle: "medium", timeStyle: "short" }),
            })}
          </p>
        ) : null}
      </div>

      {order.payUrl && !done && !dead ? (
        <a
          href={order.payUrl}
          className={`${ADMIN_BUTTON} border-accent text-accent`}
          data-testid="order-pay"
          rel="noopener noreferrer"
        >
          {t("pay")}
        </a>
      ) : null}

      {/* Оплата идёт через службу Trientes, а товар отдаёт продавец: мы видим платёж и
          не видим выдачи, и говорим это словами (правило BN). */}
      <p className="mt-3 text-[12px] leading-snug text-muted">{t("note")}</p>

      {order.status === "EXPIRED" ? (
        <p className="mt-3 text-[13px]">
          <Link href={`/${locale}/product/${order.productSlug}`} className="text-accent">
            {t("again")}
          </Link>
        </p>
      ) : (
        <div className="mt-3">
          <OrderStatus
            number={order.number}
            initial={order.status}
            goNow={query.go === "1"}
            payUrl={order.payUrl}
          />
        </div>
      )}

      <p className="mt-6 text-[13px]">
        <Link href={`/${locale}/product/${order.productSlug}`} className="text-muted hover:text-accent">
          {t("backToProduct")}
        </Link>
      </p>
    </div>
  );
}
