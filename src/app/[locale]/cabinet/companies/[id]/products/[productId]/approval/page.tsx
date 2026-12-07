import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { getViewerCompanyById, canSeeSection, canEditSection, canManageMembers } from "@/lib/business";
import { prisma } from "@/lib/prisma";
import { ADMIN_COLUMN, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { stewardCompanyId } from "@/lib/products/notify";
import { canDecide, hasDecider } from "@/lib/products/approval";
import { readBlockApprovers, readBlockChanges, readBlockVersions, readLiveApprovers } from "@/lib/products/approval-read";
import { ApprovalManager } from "@/components/product/approval-manager";
import { passportMembership } from "@/lib/products/editor-company";

export const dynamic = "force-dynamic";

/**
 * Согласование блоков паспорта и журнал версий (ТЗ WPP 13.3), слайс EE.
 *
 * Отдельная страница, а не раздел формы: на форме правят поля, а здесь читают чужую
 * правку целиком, подписывают её и смотрят историю закреплённых версий — это разные
 * занятия, и держать их в одном экране значило бы заставлять согласующего листать форму.
 */
export default async function BlockApprovalPage({
  params,
}: {
  params: Promise<{ locale: string; id: string; productId: string }>;
}) {
  const { locale, id, productId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetProducts.approval");
  const tb = await getTranslations("cabinetProducts.blocks");
  const fmt = await getFormatter();
  const { userId, company, role, permissions } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canSeeSection(permissions, "products")) notFound();

  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null },
    select: { id: true, name: true, slug: true, ownerCompanyId: true, createdByCompanyId: true, publishedAt: true },
  });
  if (!product) notFound();
  // Экран виден команде стюарда и подключённому участнику (решение ED): чужому паспорту
  // здесь делать нечего, и 404 вместо «нет права» не светит имя в крошках (правило DH).
  const membership = await passportMembership(product.id, company.id);
  const steward = stewardCompanyId(product) === company.id;
  if (!steward && !membership) notFound();

  const date = (d: Date) => fmt.dateTime(d, { dateStyle: "short", timeStyle: "short" });
  const short = (v: unknown): string => {
    if (v === null || v === undefined) return "";
    const text = typeof v === "string" ? v : JSON.stringify(v);
    return text.length > 180 ? `${text.slice(0, 180)}…` : text;
  };

  const { live } = await readLiveApprovers(product.id);
  const [approvers, changes, versions] = await Promise.all([
    readBlockApprovers(product.id),
    readBlockChanges(product.id),
    readBlockVersions(product.id),
  ]);

  const cards = changes.map((c) => {
    const verdict = canDecide(live, { block: c.block, step: c.step, status: c.status, userId: c.authorUserId }, userId);
    return {
      id: c.id,
      block: c.block,
      status: c.status,
      step: c.step,
      steps: c.steps,
      fields: c.patch.map((p) => p.field),
      patch: c.patch.map((p) => ({ field: p.field, before: short(p.before), after: short(p.after) })),
      decisions: c.decisions.map((d) => ({
        step: d.step,
        name: d.name,
        at: date(new Date(d.at)),
        decision: d.decision,
        comment: d.comment,
      })),
      comment: c.comment,
      authorName: c.authorName,
      createdAt: date(c.createdAt),
      canDecide: verdict.ok,
      blockedBy: verdict.ok ? null : verdict.reason,
      isAuthor: c.authorUserId === userId && c.status === "PENDING",
      noDecider:
        c.status === "PENDING" && !hasDecider(live, { block: c.block, step: c.step, userId: c.authorUserId }),
    };
  });

  const base = `/${locale}/cabinet/companies/${company.id}/products/${product.id}`;
  const canExport = canEditSection(permissions, "products");

  return (
    <div className={ADMIN_COLUMN}>
      <CabinetBackButton locale={locale} />
      <header className="space-y-1">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">{product.name}</p>
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        <Link href={base} className="text-sm underline">
          {t("backToPassport")}
        </Link>
      </header>

      <ApprovalManager
        companyId={company.id}
        productId={product.id}
        canAssign={steward && canManageMembers(role)}
        approvers={approvers.map((a) => ({
          id: a.id,
          username: a.username,
          name: a.name,
          block: a.block,
          step: a.step,
          selfApprove: a.selfApprove,
          expiresAt: a.expiresAt ? date(a.expiresAt) : null,
          live: a.live,
          revokeReason: a.revokeReason,
        }))}
        changes={cards}
      />

      <section className="space-y-3">
        <h2 className="text-base font-semibold">{t("versionsTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("versionsHint")}</p>
        {canExport ? (
          <a className={ADMIN_BUTTON_SECONDARY} href={`/api/product-versions/${product.id}/export`}>
            {t("exportCsv")}
          </a>
        ) : (
          <p className="text-xs text-muted-foreground">{t("exportForbidden")}</p>
        )}
        {versions.length === 0 ? <p className="text-sm text-muted-foreground">{t("versionsEmpty")}</p> : null}
        {versions.map((v) => (
          <article key={v.id} className="space-y-1 rounded-xl border border-border bg-card p-4 text-sm">
            <p className="font-semibold">
              {tb(v.block as never)} · {t("versionNo", { version: v.version })}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("versionMeta", { author: v.authorName || "—", company: v.companyName ?? "—", at: date(v.createdAt) })}
            </p>
            {v.approvals.length > 0 ? (
              <ul className="space-y-1 text-xs text-muted-foreground">
                {v.approvals.map((a, i) => (
                  <li key={i}>
                    {t("stepNo", { step: a.step })} · {a.name} · {t(`decision.${a.decision}`)}
                    {a.comment ? ` · ${a.comment}` : ""}
                  </li>
                ))}
              </ul>
            ) : null}
            {v.aiVerdict ? (
              <p className="text-xs text-muted-foreground">{t("aiVerdict", { verdict: v.aiVerdict })}</p>
            ) : null}
            <p className="break-all font-mono text-[11px] text-muted-foreground">{v.hash}</p>
          </article>
        ))}
        <p className="text-xs text-muted-foreground">{t("chainNote")}</p>
      </section>
    </div>
  );
}
