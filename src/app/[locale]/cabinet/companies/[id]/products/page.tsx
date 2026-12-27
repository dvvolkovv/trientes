import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { readCompanyProducts } from "@/lib/products/read";
import { prisma } from "@/lib/prisma";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { readProductStages } from "@/lib/products/stages-read";
import { PRODUCT_STAGES, isProductStage, stageCounts, type ProductStage } from "@/lib/products/stages";
import { BulkProductList } from "@/components/product/bulk-list";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_FILTER_GRID, ADMIN_FILTER_TILE, adminChoiceLook } from "@/lib/admin-ui";
import { classesComposerOpen, opensInComposer, servicesComposerOpen, servicesFirst } from "@/lib/products/section-kind";

export const dynamic = "force-dynamic";

/** Раздел «Товары» кабинета предприятия: паспорта, к которым оно прикасалось. */
/** Тон стадии: красным то, что ждёт действия и теряет покупателя, остальное спокойно. */
const STAGE_TONE: Record<ProductStage, string> = {
  draft: "text-accent",
  noOffer: "text-muted",
  stopped: "text-danger",
  noStock: "text-muted",
  warehouse: "text-accent",
  shelf: "text-emerald-500",
  low: "text-accent",
  out: "text-danger",
  noSchedule: "text-accent",
  service: "text-emerald-500",
};

export default async function CompanyProductsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ stage?: string }>;
}) {
  const { locale, id } = await params;
  const sp = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetProducts");
  const { userId, company, permissions, pointScope } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "products")) notFound();
  const editable = canEditSection(permissions, "products");
  // Раздел по роду занятий (слайс IY): у студии — «Услуги и занятия» и «Новое занятие».
  const services = servicesFirst(company.activities);
  const composer =
    classesComposerOpen(company.activities) &&
    canEditSection(permissions, "pricing") &&
    canEditSection(permissions, "classes");
  // Услуга и аренда (слайс JE): тот же экран, но расписание им не нужно.
  const serviceComposer = servicesComposerOpen(company.activities) && canEditSection(permissions, "pricing");

  const [rows, incoming] = await Promise.all([
    readCompanyProducts(company.id),
    // Предложения правок к паспортам, которыми владеет это предприятие.
    prisma.productRevision.count({ where: { status: "PENDING", product: { ownerCompanyId: company.id } } }),
  ]);

  const listed = company.status === "APPROVED" && !company.suspendedAt;
  // Стадии (слайс IP): выводятся из фактов, а не хранятся. Выдуманный `?stage=` отбором
  // не считается — это «без отбора», а не пустой список (правило DC).
  const stages = await readProductStages(company.id, rows);
  const counts = stageCounts([...stages.values()]);
  const stage = isProductStage(sp.stage) && counts[sp.stage] ? sp.stage : null;
  const shown = stage ? rows.filter((r) => stages.get(r.id) === stage) : rows;
  const base = `/${locale}/cabinet/companies/${company.id}/products`;
  // Склады для действий пачкой (слайс IS): приход — на любой склад, «выложить» — на полку.
  // Спрашиваем только тому, кто вправе вести склады всего предприятия.
  const stockPlaces =
    listed && canEditSection(permissions, "warehouses") && pointScope.length === 0
      ? await prisma.warehouse
          .findMany({
            where: { companyId: company.id, archivedAt: null },
            orderBy: { name: "asc" },
            select: { id: true, name: true, kind: true },
          })
          .then((ws) => ({
            warehouses: ws.map((w) => ({ id: w.id, name: w.name })),
            shelves: ws.filter((w) => w.kind === "SHELF").map((w) => ({ id: w.id, name: w.name })),
          }))
      : { warehouses: [], shelves: [] };

  return (
    <main className="max-w-[900px] mx-auto px-4 md:px-12 py-10">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="text-xs text-muted mb-6">
        <Link href={`/${locale}/cabinet/companies/${company.id}`} className="hover:text-foreground">
          {company.displayName}
        </Link>
        <span className="mx-2">/</span>
        <span>{services ? t("titleServices") : t("title")}</span>
      </nav>

      <header className="mb-6">
        <h1 className="text-[28px] font-bold tracking-[-0.02em] mb-1">{services ? t("titleServices") : t("title")}</h1>
        <p className="text-muted text-sm">{services ? t("subtitleServices") : t("subtitle")}</p>
      </header>

      {!listed ? (
        <p className="text-sm text-muted border border-hairline rounded-md p-3 mb-6">{t("notListed")}</p>
      ) : editable ? (
        <div className="grid gap-2 sm:grid-cols-2 mb-6">
          {/* Новое занятие раздел за разделом (слайс IY): у студии это главная дверь, а
              общий мастер остаётся для абонементов, услуг и товаров. */}
          {composer ? (
            <Link href={`/${locale}/cabinet/companies/${company.id}/services/new`} className={ADMIN_BUTTON}>
              {t("createClass")}
            </Link>
          ) : null}
          {/* Абонемент — второй вид того же экрана (слайс JD): прежде он заводился только
              общим мастером, а там его условия стояли формой цены в конце пути. */}
          {composer ? (
            <Link href={`/${locale}/cabinet/companies/${company.id}/services/new?kind=PASS`} className={ADMIN_BUTTON_SECONDARY}>
              {t("createPass")}
            </Link>
          ) : null}
          {serviceComposer ? (
            <Link
              href={`/${locale}/cabinet/companies/${company.id}/services/new?kind=SERVICE`}
              className={composer ? ADMIN_BUTTON_SECONDARY : ADMIN_BUTTON}
            >
              {t("createService")}
            </Link>
          ) : null}
          <Link
            href={`/${locale}/cabinet/companies/${company.id}/products/new`}
            className={composer || serviceComposer ? ADMIN_BUTTON_SECONDARY : ADMIN_BUTTON}
          >
            {composer || serviceComposer ? t("createOther") : t("create")}
          </Link>
          {/* Пачкой — вторая дверь к той же номенклатуре, и она нужна: триста раз пройти
              мастер нельзя (слайс DU, ТЗ WPP 12.2). */}
          <Link
            href={`/${locale}/cabinet/companies/${company.id}/products/import`}
            className="inline-flex items-center justify-center h-12 px-4 rounded-md border border-hairline bg-card text-sm font-medium"
          >
            {t("importLink")}
          </Link>
        </div>
      ) : null}

      {incoming > 0 ? (
        <p className="text-sm text-accent mb-4">{t("incomingRevisions", { count: incoming })}</p>
      ) : null}

      {rows.length > 1 && Object.keys(counts).length > 1 ? (
        <nav aria-label={t("stage.heading")} className={`${ADMIN_FILTER_GRID} mb-5`}>
          <Link href={base} className={`${ADMIN_FILTER_TILE} ${adminChoiceLook(null, stage === null).className}`}>
            <span className="text-[13px] font-semibold">{t("stage.all")}</span>
            <span className="num text-[12px] text-muted">{rows.length}</span>
          </Link>
          {PRODUCT_STAGES.filter((s) => counts[s]).map((s) => (
            <Link
              key={s}
              href={`${base}?stage=${s}`}
              className={`${ADMIN_FILTER_TILE} ${adminChoiceLook(null, stage === s).className}`}
            >
              <span className={`text-[13px] font-semibold ${STAGE_TONE[s]}`}>{t(`stage.${s}`)}</span>
              <span className="num text-[12px] text-muted">{counts[s]}</span>
            </Link>
          ))}
        </nav>
      ) : null}

      {rows.length === 0 ? (
        <p className="text-muted text-sm">{services ? t("emptyServices") : t("empty")}</p>
      ) : (
        <BulkProductList
          companyId={company.id}
          items={shown.map((r) => ({ id: r.id, name: r.name }))}
          canPricing={listed && canEditSection(permissions, "pricing")}
          canStock={listed && canEditSection(permissions, "warehouses") && pointScope.length === 0}
          warehouses={stockPlaces.warehouses}
          shelves={stockPlaces.shelves}
        >
          {shown.map((r) => (
            <div key={r.id} className="border border-hairline rounded-lg p-3 flex items-center gap-3">
              <div className="w-12 h-12 rounded-md bg-hairline/30 overflow-hidden flex items-center justify-center shrink-0">
                {r.photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={r.photoUrl} alt="" className="w-full h-full object-cover" />
                ) : (
                  <span className="opacity-40">📦</span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium truncate">{r.name}</div>
                {stages.get(r.id) ? (
                  <div className={`text-[11px] font-semibold ${STAGE_TONE[stages.get(r.id)!]}`}>
                    {t(`stage.${stages.get(r.id)!}`)}
                  </div>
                ) : null}
                <div className="text-[11px] text-muted">
                  {r.gtin ? <span className="num">{r.gtin} · </span> : null}
                  {t(`category.${r.category}`)}
                  {r.ownerCompanyId === company.id ? <span className="text-accent"> · {t("yours")}</span> : null}
                  {/* Черновик виден только команде: снаружи такого паспорта нет нигде. */}
                  {r.suspendedAt ? <span className="text-red-500"> · {t("suspended")}</span> : null}
                  {/* Отзыв партии гасит торговлю — молчать о нём в списке нельзя (слайс DV). */}
                  {r.recallActiveAt ? <span className="text-danger"> · {t("lifecycle.activeWithdraw")}</span> : null}
                  {!r.recallActiveAt && r.discontinuedAt ? (
                    <span className="text-muted"> · {t("lifecycle.discontinuedHeading")}</span>
                  ) : null}
                </div>
              </div>
              <Link
                href={
                  // Занятие открывается своим экраном (вариант B): именно там расписание.
                  editable &&
                  (r.kind === "SERVICE" || r.kind === "BOOKING" ? serviceComposer : composer) &&
                  opensInComposer({ kind: r.kind, parentId: r.parentId, variantCount: r._count.variants })
                    ? `/${locale}/cabinet/companies/${company.id}/services/new?draft=${r.id}`
                    : `/${locale}/cabinet/companies/${company.id}/products/${r.id}`
                }
                className="h-12 px-4 rounded-md border border-hairline text-sm flex items-center shrink-0"
              >
                {editable ? t("edit") : t("open")}
              </Link>
            </div>
          ))}
        </BulkProductList>
      )}
    </main>
  );
}
