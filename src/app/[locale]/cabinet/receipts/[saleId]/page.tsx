import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { readBuyerSale } from "@/lib/sales/read";
import { ReceiptView } from "@/components/sales/receipt-view";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ReturnBox, type ReturnBoxView } from "@/components/returns/return-box";
import { prisma } from "@/lib/prisma";
import { readConsumerBody, readReturnBySale, readReturnWindow } from "@/lib/returns/read";
import { canOpenReturn } from "@/lib/returns/rules";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/** Дата словом месяца: короткая запись читается в двух языках по-разному (решение HK). */
function day(value: Date, locale: string): string {
  return new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "long", timeZone: "UTC" }).format(value);
}

/**
 * Свой чек покупателя. Ссылка-предъявитель ему больше не нужна: чек привязан к записи,
 * и право на него — само `buyerUserId`. Сохранить копию и не уметь её открыть было бы
 * обещанием без содержания.
 */
export default async function MyReceiptPage({
  params,
}: {
  params: Promise<{ locale: string; saleId: string }>;
}) {
  const { locale, saleId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("receipt");
  const viewer = await requireCabinetUser(locale, "/cabinet/receipts");
  if (!viewer) redirect(`/${locale}/login`);

  const receipt = await readBuyerSale(viewer.id, saleId);
  if (!receipt) notFound();

  // Возврат (слайс HN). Окно считается по снимку правил **той** покупки: правка правил
  // старые покупки не трогает (пункт 4 ТЗ).
  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: { companyId: true, createdAt: true, termsVersion: true, status: true, buyerUserId: true },
  });
  const request = await readReturnBySale(saleId);
  const window = sale ? await readReturnWindow(sale) : null;
  const blocked =
    sale && window
      ? canOpenReturn({
          sale: { status: sale.status, buyerUserId: sale.buyerUserId },
          viewerId: viewer.id,
          hasRequest: Boolean(request),
          window,
        })
      : { ok: false as const, reason: "not_found" as const };
  const consumer = request?.disputeOpenedAt ? await readConsumerBody(request.companyId) : null;
  const returnView: ReturnBoxView | null = sale
    ? {
        saleId,
        locale,
        blocker: blocked.ok || request ? null : blocked.reason,
        windowUntil: window?.until ? day(window.until, locale) : null,
        windowDays: window?.days ?? null,
        termsHref: sale.termsVersion
          ? `/${locale}/companies/${sale.companyId}/terms?v=${sale.termsVersion}`
          : null,
        consumerBody: consumer?.body ?? null,
        request: request
          ? {
              id: request.id,
              state: request.state,
              reason: request.reason,
              comment: request.comment,
              photos: request.photos,
              requestedAt: day(request.requestedAt, locale),
              respondBy: day(request.respondBy, locale),
              decisionNote: request.decisionNote,
              disputeNote: request.disputeNote,
            }
          : null,
      }
    : null;

  return (
    <main className="mx-auto w-full max-w-[520px] overflow-x-clip px-4 py-8 md:px-6">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="mb-5 text-[12px] text-muted">
        <Link href={`/${locale}/cabinet/receipts`} className="hover:text-foreground">
          {t("myTitle")}
        </Link>
        <span className="mx-2">/</span>
        <span>{t("number", { number: receipt.number })}</span>
      </nav>

      <ReceiptView receipt={receipt} locale={locale} />
      {returnView ? <ReturnBox view={returnView} /> : null}
    </main>
  );
}
