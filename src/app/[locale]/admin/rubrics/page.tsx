import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireOwner } from "@/lib/authz/guard";
import { AdminNav } from "@/components/admin/nav";
import { RubricDirectory } from "@/components/admin/rubric-directory";
import { readRubricTree, readRubricUsage } from "@/lib/rubrics/read";
import { ADMIN_COLUMN } from "@/lib/admin-ui";

export const dynamic = "force-dynamic";

/**
 * Справочник рубрик (ТЗ конструктора занятий), слайс DX. Экран владельца: правка меняет
 * форму заведения паспорта у всех продавцов сразу — это управление системой, а не работа
 * по заявке (разбор AS), поэтому ни очереди, ни уровня прав у справочника нет.
 */
export default async function AdminRubricsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  if (!(await requireOwner()).ok) redirect(`/${locale}/admin/queues`);

  const t = await getTranslations("admin.rubrics");
  const tk = await getTranslations("common");
  // Архивные показываем владельцу: иначе возврат из архива сделать нечем.
  const [tree, usage] = await Promise.all([readRubricTree({ includeArchived: true }), readRubricUsage()]);

  return (
    <>
      <AdminNav locale={locale} active="rubrics" />
      <div className={ADMIN_COLUMN}>
        <header className="mb-8">
          <div className="num text-[11px] uppercase tracking-[0.3em] text-muted mb-3">{tk("kicker.admin")}</div>
          <h1 className="text-[36px] md:text-[44px] font-bold tracking-[-0.03em] mb-2">{t("title")}</h1>
          <p className="text-muted">{t("subtitle")}</p>
        </header>
        <RubricDirectory tree={tree} usage={Object.fromEntries(usage)} locale={locale} />
      </div>
    </>
  );
}
