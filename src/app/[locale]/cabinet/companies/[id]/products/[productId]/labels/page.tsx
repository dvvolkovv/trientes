import { formatTrientesNo } from "@/lib/classification/tcc";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById, canSeeSection } from "@/lib/business";
import { brandQrOf } from "@/lib/brand-qr";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { QrCodeSvg } from "@/components/qr-button";
import { gs1DigitalLink, gs1LotLink } from "@/lib/public-api/gs1";
import { LOT_QUERY } from "@/lib/products/lot-check";
import { readLotsForLabels } from "@/lib/products/lot-check-read";

export const dynamic = "force-dynamic";

const SITE = "https://trientes.org";

/**
 * Этикетки для упаковки (ТЗ WPP 13А.1, слайс FA): QR паспорта и QR каждой партии, лист
 * под печать.
 *
 * Решения, которые стоит помнить:
 *
 * - **Есть штрихкод — печатаем GS1 Digital Link** (`/01/<GTIN>[/10/<партия>]`): его читают
 *   чужие системы, и он сам выбирает язык по `Accept-Language` (слайс EM). Нет штрихкода —
 *   прямая ссылка с `?lot=`: товар без кода живёт своим паспортом (правило BB).
 * - **Партии показываем по праву на склады** (`warehouses: VIEW`): коды партий — сведения о
 *   хозяйстве, а не о вещи. Сама этикетка паспорта — по праву на паспорта.
 * - **NFC мы не программируем**, и это сказано словами: метку пишет устройство, у нас
 *   только адрес — тот же, что в QR. Обещать «NFC» значило бы обещать чужую программу.
 * - **Своего сканера не заводим**: QR читает штатная камера телефона (решение `QrButton`).
 */
export default async function ProductLabelsPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; productId: string }>;
}) {
  const { locale, id, productId } = await params;
  setRequestLocale(locale);
  const [t, f] = await Promise.all([getTranslations("cabinetProductLabels"), getFormatter()]);
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "products")) notFound();

  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null },
    select: { id: true, name: true, slug: true, gtin: true, publishedAt: true, trientesNo: true },
  });
  if (!product) notFound();

  // Партии принадлежат паре «предприятие × товар» (EY) — печатаем свои, а не чужие.
  const brand = brandQrOf(company);
  const lots = canSeeSection(permissions, "warehouses")
    ? await readLotsForLabels(company.id, product.id)
    : [];

  const passportUrl =
    gs1DigitalLink(SITE, product.gtin) ?? `${SITE}/${locale}/product/${product.slug}`;
  const lotUrl = (code: string) =>
    gs1LotLink(SITE, product.gtin, code) ??
    `${SITE}/${locale}/product/${product.slug}?${LOT_QUERY}=${encodeURIComponent(code)}`;

  const card = "rounded-[12px] border border-hairline bg-card p-4 text-center print:border-black";

  return (
    <main className="mx-auto w-full max-w-[900px] overflow-x-clip px-4 py-8 md:px-6">
      <div className="mb-4 print:hidden">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="mb-5 break-words text-[12px] text-muted print:hidden">
        <Link href={`/${locale}/cabinet/companies/${company.id}`} className="hover:text-foreground">
          {company.displayName}
        </Link>
        <span className="mx-2">/</span>
        <Link
          href={`/${locale}/cabinet/companies/${company.id}/products/${product.id}`}
          className="hover:text-foreground"
        >
          {product.name}
        </Link>
        <span className="mx-2">/</span>
        <span>{t("title")}</span>
      </nav>

      <header className="mb-5">
        <h1 className="text-[26px] font-bold tracking-[-0.02em]">{t("title")}</h1>
        <p className="mt-1 text-[13px] leading-snug text-muted">{t("subtitle")}</p>
        {!product.publishedAt ? (
          <p className="mt-2 text-[13px] leading-snug text-accent print:hidden">{t("draft")}</p>
        ) : null}
      </header>

      <section className="mb-8">
        <h2 className="mb-3 text-xs uppercase tracking-[0.2em] text-muted">{t("passportHeading")}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className={card}>
            <QrCodeSvg text={passportUrl} label={product.name} size={180} brand={brand} />
            <p className="mt-2 break-words text-[13px] font-semibold">{product.name}</p>
            {/* Номер позиции Trientes (слайс JV) — его набирают, когда QR не читается. */}
            <p className="num text-[12px] text-muted">{formatTrientesNo(product.trientesNo)}</p>
            <p className="mt-1 break-all font-mono text-[11px] text-muted">{passportUrl}</p>
          </div>
          <div className="text-[12.5px] leading-snug text-muted">
            <p>{product.gtin ? t("gs1Note") : t("plainNote")}</p>
            <p className="mt-2">{t("nfcNote")}</p>
            <p className="mt-2">{t("printNote")}</p>
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-xs uppercase tracking-[0.2em] text-muted">{t("lotsHeading")}</h2>
        {!canSeeSection(permissions, "warehouses") ? (
          <p className="text-[13px] leading-snug text-muted">{t("lotsNoAccess")}</p>
        ) : lots.length === 0 ? (
          <p className="text-[13px] leading-snug text-muted">{t("lotsEmpty")}</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {lots.map((lot) => (
              <div key={lot.code} className={card}>
                <QrCodeSvg text={lotUrl(lot.code)} label={lot.code} size={160} brand={brand} />
                <p className="mt-2 break-words font-mono text-[13px] font-semibold">{lot.code}</p>
                {/* Отозванная и просроченная партия печатаются с честной пометкой, а не
                    «годен до»: подпись-ложь на наклейке хуже её отсутствия (правило AI).
                    Скрывать их нельзя — продавец должен видеть, что эти наклейки клеить
                    не надо. Отзыв старше срока (правило `lotState` EY). */}
                <p
                  className={`mt-1 text-[11.5px] ${
                    lot.recallId || (lot.expiresAt && lot.expiresAt.getTime() <= Date.now())
                      ? "font-medium text-danger"
                      : "text-muted"
                  }`}
                >
                  {lot.recallId
                    ? t("recalledLabel")
                    : !lot.expiresAt
                      ? t("noExpiry")
                      : lot.expiresAt.getTime() <= Date.now()
                        ? t("expiredLabel", { date: f.dateTime(lot.expiresAt, { dateStyle: "medium" }) })
                        : t("expires", { date: f.dateTime(lot.expiresAt, { dateStyle: "medium" }) })}
                </p>
                <p className="mt-1 break-words text-[11px] text-muted">{product.name}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
