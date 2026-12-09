import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canSeeSection } from "@/lib/business";
import { prisma } from "@/lib/prisma";
import { editKind } from "@/lib/products/rules";
import { findSimilarProducts } from "@/lib/products/read";
import { levelInputOf } from "@/lib/products/level-input";
import { liveAttestationCount } from "@/lib/products/attestation-read";
import { publishReadiness } from "@/lib/products/publish";
import { stewardCompanyId } from "@/lib/products/notify";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { PublishPanel } from "@/components/product/publish-panel";
import { hasBanned } from "@/lib/products/restrictions";
import { readStoredCheck } from "@/lib/products/ai-check-run";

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

  const readiness = publishReadiness(levelInputOf(product, await liveAttestationCount(product.id)));
  const similar = await findSimilarProducts({ name: product.name, brand: product.brand, excludeId: product.id });
  const canSign = editKind(product, editor, null) === "direct";
  // Записанную проверку читаем, а не заказываем: открытие окна публикации не должно
  // стоить денег само по себе (правило BH).
  const ai = await readStoredCheck(product, locale);
  // Подпись публикует и черновые варианты модели (слайс DT) — значит, их надо назвать
  // до нажатия: подписывают то, что прочитали.
  const draftVariants = await prisma.product.count({
    where: { parentId: product.id, publishedAt: null, deletedAt: null },
  });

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
      </header>

      <PublishPanel
        companyId={company.id}
        productId={product.id}
        locale={locale}
        slug={product.slug}
        ready={readiness.ready}
        missing={readiness.missing}
        similar={similar.map((r) => ({ id: r.id, slug: r.slug, name: r.name, brand: r.brand }))}
        canSign={canSign}
        fillHref={base}
        bannedGroup={hasBanned(product.restrictions)}
        draftVariants={draftVariants}
        // Согласие, подписанное пакетом загрузки (слайс DU): второй раз то же согласие
        // не спрашиваем, но на экране говорим, что оно есть.
        signedInBatch={product.publishConsentVersion !== null}
        aiCheck={
          ai
            ? {
                verdict: ai.verdict,
                findings: ai.findings,
                note: ai.note,
                stale: !ai.fresh,
                checkedAt: ai.checkedAt.toISOString(),
              }
            : null
        }
      />
    </main>
  );
}
