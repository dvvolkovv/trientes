import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { getViewerCompanyById, canManageMembers } from "@/lib/business";
import { launchFacts } from "@/lib/modules/launch-read";
import { launchSteps, launchProgress, type LaunchStep } from "@/lib/modules/launch";
import { ADMIN_COLUMN, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { StepList, type StepRow } from "@/components/cabinet/step-list";
import { helpKeyForLaunchStep } from "@/lib/help/registry";
import { NOT_DELETED } from "@/lib/soft-delete";
import type { Locale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Мастер запуска предприятия (слайс GT, ТЗ «Мастер запуска бизнеса»).
 *
 * Своих форм у мастера нет: каждый шаг ведёт в своё уже существующее место (правило BW о
 * двух дверях). Состояние шага — из фактов базы, ни одной новой колонки (§ 2 спеки).
 *
 * Видит владелец, как `/modules` (GS) и `/payments` (CP): мастер показывает состояние
 * проверки и приёма оплаты, а это владельческое. Сотруднику — 404, а не «нет доступа» (DH).
 */
export default async function CompanyLaunchPage({
  params,
}: {
  params: Promise<{ locale: Locale; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("business.launch");
  const tHelp = await getTranslations("help");
  const { userId, company, role } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();
  if (!canManageMembers(role)) notFound();

  const row = await prisma.company.findFirst({
    where: { id: company.id, ...NOT_DELETED },
    select: {
      id: true,
      displayName: true,
      legalName: true,
      countryCode: true,
      city: true,
      description: true,
      logoUrl: true,
      status: true,
      suspendedAt: true,
      cashbackBasePercent: true,
      activities: true,
      moduleOverrides: true,
      kybStatus: true,
      kybRejectionReason: true,
      booksTenantId: true,
    },
  });
  if (!row) notFound();

  const facts = await launchFacts(row);
  const steps = launchSteps(facts);
  const { done, total } = launchProgress(steps);
  const companyId = company.id;
  const base = `/${locale}/cabinet/companies/${companyId}`;

  // Куда ведёт шаг. Пусто — вести некуда: шаг ждёт человека платформы или уже закрыт.
  function hrefOf(step: LaunchStep): string | null {
    if (step.state === "waiting") return null;
    switch (step.key) {
      case "profile":
        return `${base}?edit=1`;
      case "activities":
        return `${base}/modules`;
      case "place":
        // Не хватает точки — ведём к точкам, остальное правится в карточке.
        return step.missing?.includes("point") ? `${base}/points#add-point` : `${base}?edit=1`;
      case "items":
        return step.missing?.includes("stock")
          ? `${base}/warehouses`
          : step.missing?.includes("schedule")
            ? `${base}/classes`
            : `${base}/products/new`;
      case "books":
        return `${base}/accounting#books`;
      case "marketing":
        return `${base}/promos`;
      case "payments":
        // Зависимость не выполнена — ведём туда, где её закрывают: к документам проверки.
        return step.state === "blocked" ? `${base}?kyb=1` : `${base}/payments`;
      case "publish":
        return step.state === "done" ? `/${locale}/companies/${companyId}` : base;
    }
  }

  const rows: StepRow[] = steps.map((step, i) => ({
    key: step.key,
    helpHref: `/${locale}/help/${helpKeyForLaunchStep(step.key)}?company=${company.id}`,
    helpLabel: `${tHelp("title")} ${t(`step.${step.key}`)}`,
    mark: step.state === "done" ? "✓" : step.state === "todo" ? String(i + 1) : "–",
    tone: step.state === "done" ? "done" : step.state === "todo" ? "todo" : "muted",
    title: t(`step.${step.key}`),
    hint: [
      step.state === "done"
        ? t(`doneHint.${step.key}`)
        : step.state === "waiting"
          ? t(`waiting.${step.key}`)
          : step.state === "blocked"
            ? t(`blocked.${step.blockedBy === "suspended" ? "suspended" : "kyb"}`)
            : step.missing && step.missing.length > 0
              ? t("missing", { list: step.missing.map((m) => t(`need.${m}`)).join(", ") })
              : t(`todoHint.${step.key}`),
      step.optional ? t("optional") : null,
    ]
      .filter(Boolean)
      .join(" · "),
    href: hrefOf(step),
  }));

  return (
    <main className={`${ADMIN_COLUMN} overflow-x-clip py-8 space-y-6`}>
      <CabinetBackButton locale={locale} />
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>

      <StepList heading={t("heading")} progress={t("progress", { done, total })} rows={rows} />

      {/* Проверка предприятия — строка внутри шага данных, а не свой шаг: одобрение нужно
          ровно для приёма оплаты, и задание «пройдите KYB» у того, кто оплату не берёт,
          ничего не открывает (правило BE, § 3 спеки). */}
      <section className="rounded-[22px] border border-hairline bg-card p-4 space-y-2">
        <h2 className="text-xs uppercase tracking-[0.2em] text-muted">{t("kyb.heading")}</h2>
        <p className="text-[13px]">{t(`kyb.${facts.kyb}`)}</p>
        {facts.kyb === "rejected" && row.kybRejectionReason ? (
          <p className="text-[12px] text-red-300">{row.kybRejectionReason}</p>
        ) : null}
        {facts.kyb === "none" || facts.kyb === "rejected" ? (
          <Link href={`${base}?kyb=1`} className={ADMIN_BUTTON_SECONDARY}>
            {t("kyb.cta")}
          </Link>
        ) : null}
      </section>

      <p className="px-1 text-[11.5px] text-muted">{t("note")}</p>
    </main>
  );
}
