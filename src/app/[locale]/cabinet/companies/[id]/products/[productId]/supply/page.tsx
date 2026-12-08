import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { readWarehouses } from "@/lib/warehouse/read";
import { readBuyerPrice } from "@/lib/products/wholesale-read";
import { supplyChannelActor, producerTarget } from "@/lib/supply/passport";
import { sellerAccessActor } from "@/lib/products/seller-access";
import { buyerGrounds, readPassportOrders } from "@/lib/supply/passport-read";
import { PassportOrderForm } from "@/components/supply/passport-order-form";
import { CabinetBackButton } from "@/components/cabinet/back-button";

export const dynamic = "force-dynamic";

/**
 * Вкладка «Закупки» паспорта (ТЗ WPP 15.5 п. 4, слайс EW; спека
 * `docs/superpowers/specs/2026-12-09-wpp-passport-supply-channel-design.md`).
 *
 * Видят её **только две стороны** (так в ТЗ): производитель-стюард паспорта и
 * предприятие-покупатель, у которого есть основание покупать или уже есть заказ.
 * Остальным — 404.
 *
 * История заказов по позиции **выводится, а не хранится**: у строк заказа уже есть
 * `productId`. Переписка висит на самом заказе (у неё есть предмет, две стороны и конец),
 * поэтому здесь видны заказы, последняя реплика и значок непрочитанного — это и есть
 * «переписка по позиции видна».
 */
export default async function PassportSupplyPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; productId: string }>;
}) {
  const { locale, id, productId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetProductSupply");
  const ts = await getTranslations("supply");
  const { userId, company, permissions, pointScope } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();

  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null },
    select: {
      id: true,
      name: true,
      slug: true,
      ownerCompanyId: true,
      createdByCompanyId: true,
      publishedAt: true,
    },
  });
  if (!product) notFound();

  const grounds = await buyerGrounds({
    productId: product.id,
    companyId: company.id,
    ownerCompanyId: product.ownerCompanyId,
  });
  const actor = supplyChannelActor(product, {
    companyId: company.id,
    canSeeSupply: canSeeSection(permissions, "supply"),
    hasBuyingGround: grounds.hasBuyingGround,
    hasOrders: grounds.hasOrders,
  });
  if (!actor) notFound();

  const editable = canEditSection(permissions, "supply") && !company.suspendedAt && !company.deletedAt;
  const orders = await readPassportOrders({ productId: product.id, companyId: company.id, actor });

  // Производитель и его состояние: заявку читать некому, если он не залистован, снят
  // надзором или удалён — и об этом говорим словами, а не прячем кнопку (правило BG).
  const producerId = sellerAccessActor(product);
  const producer =
    actor === "BUYER" && producerId
      ? await prisma.company.findFirst({
          where: { id: producerId, status: "APPROVED", suspendedAt: null, deletedAt: null },
          select: { id: true, displayName: true, legalName: true },
        })
      : null;
  const target =
    actor === "BUYER"
      ? producerTarget(product, { buyerCompanyId: company.id, producerLive: producer !== null })
      : null;

  // Действующая оптовая цена — одно из «условий», которые знает паспорт (ТЗ): цену
  // считает тот же модуль, что подставит её в строку заказа (EQ) — у числа один автор.
  const price =
    actor === "BUYER" && target?.ok
      ? await readBuyerPrice({
          productId: product.id,
          buyerCompanyId: company.id,
          ownerCompanyId: target.producerCompanyId,
          qty: 1,
          country: company.countryCode,
        })
      : null;

  const warehouses =
    actor === "BUYER" && editable
      ? (await readWarehouses(company.id, pointScope)).filter((w) => !w.archivedAt)
      : [];

  const d = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);
  const base = `/${locale}/cabinet/companies/${company.id}`;

  return (
    <main className="max-w-[900px] mx-auto px-4 md:px-12 py-10 overflow-x-clip">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="text-xs text-muted mb-6 break-words">
        <Link href={base} className="hover:text-foreground">
          {company.displayName}
        </Link>
        <span className="mx-2">/</span>
        <Link href={`${base}/products/${product.id}`} className="hover:text-foreground">
          {product.name}
        </Link>
        <span className="mx-2">/</span>
        <span>{t("title")}</span>
      </nav>

      <header className="mb-6">
        <h1 className="text-[28px] font-bold tracking-[-0.02em] mb-1">{t("title")}</h1>
        <p className="text-muted text-sm">{t(actor === "PRODUCER" ? "asProducer" : "asBuyer")}</p>
      </header>

      {actor === "BUYER" ? (
        <section className="mb-8 border border-hairline rounded-lg p-4">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("producerHeading")}</h2>
          {target?.ok && producer ? (
            <>
              <p className="text-sm mb-1">{producer.displayName || producer.legalName}</p>
              {price?.resolved ? (
                <p className="text-[13px] text-muted num mb-3">
                  {t("priceNow", {
                    price: price.resolved.price,
                    currency: price.resolved.currency,
                    unit: price.resolved.unit,
                  })}
                </p>
              ) : (
                <p className="text-[13px] text-muted mb-3">{t("priceNone")}</p>
              )}
              {editable ? (
                <PassportOrderForm
                  companyId={company.id}
                  productId={product.id}
                  locale={locale}
                  warehouses={warehouses.map((w) => ({ id: w.id, name: w.name }))}
                />
              ) : (
                <p className="text-[13px] text-muted">{ts("readOnly")}</p>
              )}
            </>
          ) : (
            <p className="text-sm text-muted">
              {t(`noProducer.${target && !target.ok ? target.reason : "no_producer"}`)}
            </p>
          )}
        </section>
      ) : null}

      <section>
        <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("historyHeading")}</h2>
        {orders.length === 0 ? (
          <p className="text-sm text-muted">{t("historyEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {orders.map((o) => (
              <li key={o.id} className="border border-hairline rounded-lg p-3">
                <Link
                  href={`${base}/supply/${o.id}`}
                  className="text-sm font-medium hover:text-accent break-words"
                >
                  {o.counterpartName}
                </Link>
                {o.unread > 0 ? (
                  <span className="ml-2 rounded-full bg-accent px-2 py-0.5 text-[10.5px] font-bold text-accent-foreground">
                    🔔 {o.unread}
                  </span>
                ) : null}
                {o.changesProposed ? (
                  <span className="ml-2 rounded-full border border-hairline px-2 py-0.5 text-[10.5px]">
                    {t("changesWaiting")}
                  </span>
                ) : null}
                <div className="text-[11px] text-muted num mt-1 break-words">
                  {ts(`status.${o.status}`)} · {t("qtyLine", { qty: o.qty, unit: o.unit })}
                  {o.receivedQty > 0 ? ` · ${t("receivedLine", { qty: o.receivedQty })}` : ""}
                  {o.price !== null ? ` · ${o.price.toFixed(2)} ${o.currency}` : ""}
                  {o.warehouseName ? ` · ${o.warehouseName}` : ""}
                  {d(o.confirmedEta) ? ` · ${ts("confirmedEta")} ${d(o.confirmedEta)}` : ""}
                  {` · ${d(o.createdAt)}`}
                </div>
                {o.lastMessage ? (
                  <p className="text-[12px] text-muted mt-2 break-words">
                    {o.lastMessage.side === "BUYER" ? ts("sideBuyerLabel") : ts("sideSupplierLabel")}:{" "}
                    {o.lastMessage.body.slice(0, 140)}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
