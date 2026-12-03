import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canSeeSection } from "@/lib/business";
import { prisma } from "@/lib/prisma";
import { editKind } from "@/lib/products/rules";
import { findSimilarProducts } from "@/lib/products/read";
import { levelInputOf } from "@/lib/products/level-input";
import { publishReadiness, CLOUD_FIELD_KEYS, KEPT_FIELD_KEYS } from "@/lib/products/publish";
import { stewardCompanyId } from "@/lib/products/notify";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { PublishConsent } from "@/components/product/publish-consent";

export const dynamic = "force-dynamic";

/**
 * Окно предупреждения перед публикацией паспорта в облако Trientes (ТЗ WPP 9.1), слайс DH.
 *
 * Отдельная страница, а не модальное окно: на телефоне диалог — это всё равно ещё один
 * экран, а здесь нужен скролл по таблице полей и по списку похожих паспортов.
 */
export default async function PublishPassportPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; productId: string }>;
}) {
  const { locale, id, productId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetProducts");
  const tp = await getTranslations("products");
  const { userId, company, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "products")) notFound();

  const product = await prisma.product.findFirst({ where: { id: productId, deletedAt: null } });
  if (!product) notFound();
  // Публикует та команда, за которой паспорт: чужого черновика этот экран не показывает.
  if (stewardCompanyId(product) !== company.id) notFound();
  const editor = {
    id: company.id,
    status: company.status,
    suspendedAt: company.suspendedAt,
    deletedAt: company.deletedAt,
    permissions,
  };
  const base = `/${locale}/cabinet/companies/${company.id}/products/${product.id}`;
  // Уже опубликованному здесь делать нечего: возврата в черновик нет (решение DH).
  if (product.publishedAt) redirect(base);

  const readiness = publishReadiness(levelInputOf(product));
  const similar = await findSimilarProducts({ name: product.name, brand: product.brand, excludeId: product.id });
  const canSign = editKind(product, editor) === "direct";

  return (
    <main className={`${ADMIN_COLUMN} py-10`}>
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="text-xs text-muted mb-6">
        <Link href={base} className="hover:text-foreground">
          {product.name}
        </Link>
        <span className="mx-2">/</span>
        <span>{t("publish.title")}</span>
      </nav>

      <header className="mb-6">
        <div className="num mb-2 text-[11px] uppercase tracking-[0.3em] text-muted">{t("publish.kicker")}</div>
        <h1 className="text-[26px] font-bold tracking-[-0.03em] sm:text-[32px]">{t("publish.title")}</h1>
        <p className="mt-3 text-sm">{t("publish.warning")}</p>
        {/* Номер паспорта — его адрес: идентификатора из контракта у нас нет, и
            выдумывать его значило бы обещать запись в сети (решение DH). */}
        <p className="mt-2 text-[13px] text-muted">
          {t("publish.number")} <span className="num">{product.slug}</span>
        </p>
      </header>

      <section className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-[22px] border border-hairline bg-card p-4">
          <h2 className="text-sm font-semibold mb-2">{t("publish.cloudHeading")}</h2>
          <ul className="list-disc list-inside text-[13px] text-muted space-y-1">
            {CLOUD_FIELD_KEYS.map((key) => (
              <li key={key}>{t(`publish.cloudField.${key}`)}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-[22px] border border-hairline bg-card p-4">
          <h2 className="text-sm font-semibold mb-2">{t("publish.keptHeading")}</h2>
          <ul className="list-disc list-inside text-[13px] text-muted space-y-1">
            {KEPT_FIELD_KEYS.map((key) => (
              <li key={key}>{t(`publish.keptField.${key}`)}</li>
            ))}
          </ul>
        </div>
      </section>

      {similar.length > 0 ? (
        <section className="mt-6 rounded-[22px] border border-hairline bg-card p-4">
          <h2 className="text-sm font-semibold mb-1">{t("publish.similarHeading")}</h2>
          {/* Совет, а не запрет: сходство имён мы знаем, тождество вещей — нет. */}
          <p className="text-[12px] text-muted mb-3">{t("publish.similarHint")}</p>
          <ul className="space-y-2">
            {similar.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2">
                <span className="text-[13px]">
                  {row.name}
                  {row.brand ? <span className="text-muted"> · {row.brand}</span> : null}
                </span>
                <span className="flex gap-3">
                  <Link href={`/${locale}/product/${row.slug}`} className="text-accent text-[13px]">
                    {t("publish.similarOpen")}
                  </Link>
                  <Link
                    href={`/${locale}/cabinet/companies/${company.id}/products/${row.id}`}
                    className="text-accent text-[13px]"
                  >
                    {t("publish.similarJoin")}
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {readiness.ready ? null : (
        <section className="mt-6 rounded-[22px] border border-hairline bg-card p-4">
          <h2 className="text-sm font-semibold mb-2">{t("publish.incompleteHeading")}</h2>
          <ul className="list-disc list-inside text-[13px] text-muted space-y-1">
            {readiness.missing.map((m) => (
              <li key={m}>{m.startsWith("attr:") ? tp(`attr.${m.slice(5)}`) : tp(`levelMissing.${m}`)}</li>
            ))}
          </ul>
          <Link href={base} className="mt-3 inline-block text-accent text-[13px]">
            {t("publish.fillLink")}
          </Link>
        </section>
      )}

      <div className="mt-6">
        <PublishConsent
          companyId={company.id}
          productId={product.id}
          locale={locale}
          ready={readiness.ready}
          canSign={canSign}
        />
      </div>
    </main>
  );
}
