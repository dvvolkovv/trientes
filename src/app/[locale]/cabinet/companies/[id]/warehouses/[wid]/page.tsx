import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import {
  readCompanyLots,
  readLotTrackedProducts,
  readMovableProducts,
  readMovements,
  readWarehouse,
  readWarehouseStock,
  readWarehouses,
} from "@/lib/warehouse/read";
import { MovementForm } from "@/components/warehouse/movement-form";
import { ArchiveWarehouseButton } from "@/components/warehouse/archive-button";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { LineIcon } from "@/components/icons/line-icon";
import { stockValue } from "@/lib/warehouse/cost";

export const dynamic = "force-dynamic";

/** Один склад: остатки числами, форма движения и последние движения по нему. */
export default async function WarehousePage({
  params,
}: {
  params: Promise<{ locale: string; id: string; wid: string }>;
}) {
  const { locale, id, wid } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("warehouses");
  const format = await getFormatter();
  const { userId, company, permissions, pointScope } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "warehouses")) notFound();
  const editable = canEditSection(permissions, "warehouses");

  const warehouse = await readWarehouse(company.id, wid, pointScope);
  if (!warehouse) notFound();

  const [stock, movements, all, products, lots, trackedProductIds] = await Promise.all([
    readWarehouseStock(warehouse.id),
    readMovements(company.id, { warehouseId: warehouse.id, take: 30, scope: pointScope }),
    // Второй конец перемещения — только склады участка: отдать в список склад,
    // которого сотрудник не видит, значило бы предложить запрещённое движение.
    readWarehouses(company.id, pointScope),
    readMovableProducts(company.id),
    // Партии предприятия (слайс EY): форма движения выбирает их, а список ниже
    // показывает сроки — просроченное не продаётся и ждёт списания.
    readCompanyLots(company.id),
    // Где учёт партий включён: у таких товаров движение обязано назвать партию.
    readLotTrackedProducts(company.id),
  ]);

  const value = stockValue(stock);

  return (
    <main className="max-w-[900px] mx-auto px-4 md:px-12 py-10">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="text-xs text-muted mb-6">
        <Link href={`/${locale}/cabinet/companies/${company.id}/warehouses`} className="hover:text-foreground">
          {t("title")}
        </Link>
        <span className="mx-2">/</span>
        <span>{warehouse.name}</span>
      </nav>

      <header className="mb-6">
        <h1 className="text-[28px] font-bold tracking-[-0.02em] mb-1">{warehouse.name}</h1>
        <p className="text-muted text-sm">
          {t(`kinds.${warehouse.kind}`)}
          {warehouse.point ? ` · ${warehouse.point.name}` : warehouse.online ? ` · ${t("onlineShelf")}` : null}
          {warehouse.archivedAt ? ` · ${t("archived")}` : null}
        </p>
      </header>

      <section className="mb-8">
        <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("stockHeading")}</h2>
        {stock.length === 0 ? (
          <p className="text-sm text-muted">{t("stockEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {stock.map((s) => (
              <li key={`${s.productId}|${s.lotId ?? ""}`} className="border border-hairline rounded-lg p-3 flex items-center gap-3">
                <div className="w-10 h-10 rounded-md bg-hairline/30 overflow-hidden flex items-center justify-center shrink-0">
                  {s.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={s.photoUrl} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <span className="opacity-40">
                      <LineIcon name="box" className="w-[18px] h-[18px]" />
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <Link href={`/${locale}/product/${s.slug}`} className="block truncate text-sm font-medium hover:text-accent">
                    {s.name}
                  </Link>
                  {s.brand ? <div className="text-[11px] text-muted truncate">{s.brand}</div> : null}
                  {s.lotCode ? (
                    <div
                      className={`text-[11px] truncate ${
                        s.lotState === "expired" || s.lotState === "recalled"
                          ? "text-danger"
                          : s.lotState === "soon"
                            ? "text-accent"
                            : "text-muted"
                      }`}
                    >
                      {t("lotLine", { code: s.lotCode })}
                      {/* Отозванная партия названа отзывом: списывают её по инструкции
                          производителя, а не «по просрочке» (правило BG). */}
                      {s.lotState === "recalled" ? ` · ${t("lotRecalled")}` : null}
                      {s.lotExpiresAt && s.lotState !== "recalled"
                        ? ` · ${
                            s.lotState === "expired"
                              ? t("lotExpired", { date: format.dateTime(s.lotExpiresAt, { dateStyle: "short" }) })
                              : t("lotExpires", { date: format.dateTime(s.lotExpiresAt, { dateStyle: "short" }) })
                          }`
                        : null}
                    </div>
                  ) : null}
                </div>
                <div className="num text-sm shrink-0">{s.qty}</div>
              </li>
            ))}
          </ul>
        )}
        {/* Стоимость остатка по себестоимости партий (слайс HI): по валютам раздельно —
            складывать их нельзя (правило EI), а количество без себестоимости названо
            числом, иначе сумма читалась бы как стоимость всего склада (правило BK). */}
        {stock.length > 0 && (value.byCurrency.length > 0 || value.unknownQty > 0) ? (
          <p className="mt-3 text-[11.5px] leading-snug text-muted">
            {value.byCurrency.length > 0 ? (
              <>
                {value.byCurrency
                  .map((v) => t("stockValue", { amount: format.number(v.amount, { style: "currency", currency: v.currency }) }))
                  .join(" · ")}
                {value.unknownQty > 0 ? ` · ${t("stockValueUnknown", { qty: value.unknownQty })}` : null}
              </>
            ) : (
              // Ни одной названной себестоимости — об этом говорит одна строка, а не две
              // об одном (правило CV): «стоимость ноль» было бы неправдой.
              t("stockValueNone")
            )}
          </p>
        ) : null}
      </section>

      {editable && !warehouse.archivedAt ? (
        <div className="mb-8">
          <MovementForm
            companyId={company.id}
            defaultWarehouseId={warehouse.id}
            warehouses={all.filter((w) => !w.archivedAt).map((w) => ({ id: w.id, name: w.name, kind: w.kind }))}
            products={products.map((p) => ({ id: p.id, name: p.name, currency: p.currency }))}
            // Товары с включённым учётом партий: у них «без партии» в выборе нет.
            tracked={trackedProductIds}
            lots={lots
              // Отозванная партия в выборе **остаётся**: её надо списать расходом и
              // принять обратно от покупателей (правило EY — платформа ничего не стирает).
              // Пометку несёт сам список выше.
              .filter((l) => !l.archived)
              .map((l) => ({
                lotId: l.lotId,
                productId: l.productId,
                code: l.code,
                expiresAt: l.expiresAt,
                stock: l.stock,
                recalled: l.recalled,
              }))}
          />
        </div>
      ) : null}

      {lots.length > 0 ? (
        <section className="mb-8">
          <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("lotsHeading")}</h2>
          <ul className="flex flex-col gap-1 text-[13px]">
            {lots.map((l) => (
              <li key={l.lotId} className="border border-hairline rounded-md px-3 py-2 break-words">
                <span className="num">{l.code}</span>
                {" · "}
                {l.productName}
                {" · "}
                <span className="num">{t("lotHere", { qty: l.stock[warehouse.id] ?? 0 })}</span>
                {l.recalled ? <span className="text-danger"> · {t("lotRecalled")}</span> : null}
                {l.expiresAt ? (
                  <span className={l.state === "expired" ? "text-danger" : l.state === "soon" ? "text-accent" : "text-muted"}>
                    {" · "}
                    {l.state === "expired"
                      ? t("lotExpired", { date: format.dateTime(l.expiresAt, { dateStyle: "short" }) })
                      : t("lotExpires", { date: format.dateTime(l.expiresAt, { dateStyle: "short" }) })}
                  </span>
                ) : (
                  <span className="text-muted"> · {t("lotNoExpiry")}</span>
                )}
                {l.unitCost !== null && l.costCurrency ? (
                  <span className="text-muted">
                    {" · "}
                    {t("lotCost", {
                      amount: format.number(l.unitCost, { style: "currency", currency: l.costCurrency }),
                    })}
                  </span>
                ) : null}
                {l.archived ? <span className="text-muted"> · {t("lotArchived")}</span> : null}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11.5px] leading-snug text-muted">{t("lotsNote")}</p>
        </section>
      ) : null}

      <section className="mb-8">
        <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("movesHeading")}</h2>
        {movements.length === 0 ? (
          <p className="text-sm text-muted">{t("movesEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-1 text-[13px]">
            {movements.map((m) => (
              <li key={m.id} className="border border-hairline rounded-md px-3 py-2">
                <span className="num">{format.dateTime(m.createdAt, { dateStyle: "short" })}</span>
                {" · "}
                {t(`moveKinds.${m.kind}`)}
                {" · "}
                <span className="num">{m.qty}</span>
                {" · "}
                {m.productName}
                {m.status !== "DONE" ? <span className="text-muted"> · {t(`moveStatus.${m.status}`)}</span> : null}
                {m.note ? <span className="text-muted"> · {m.note}</span> : null}
                {m.authorName ? <span className="text-muted"> · {m.authorName}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {editable ? (
        <ArchiveWarehouseButton
          companyId={company.id}
          warehouseId={warehouse.id}
          archived={Boolean(warehouse.archivedAt)}
        />
      ) : null}
    </main>
  );
}
