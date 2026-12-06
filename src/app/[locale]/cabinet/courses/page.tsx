import Link from "next/link";
import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { readMyCourses } from "@/lib/courses/read";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ADMIN_COLUMN, ADMIN_TILE } from "@/lib/admin-ui";

export const dynamic = "force-dynamic";

/**
 * «Мои курсы» (слайс EC). Доступ рождается из привязанного чека кассы или руки продавца,
 * поэтому поля ввода кода тут нет вовсе — второго кода у курса не бывает (решение EC).
 */
export default async function MyCoursesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("myCourses");
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) redirect(`/${locale}/login?next=${encodeURIComponent(`/${locale}/cabinet/courses`)}`);

  const rows = await readMyCourses(userId);

  return (
    <main className={`${ADMIN_COLUMN} max-w-[720px] py-10`}>
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <header className="mb-6">
        <h1 className="mb-1 text-[28px] font-bold tracking-[-0.02em]">{t("title")}</h1>
        <p className="text-sm text-muted">{t("subtitle")}</p>
      </header>

      {rows.length === 0 ? (
        <p className="text-sm text-muted">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((row) => (
            <li key={row.accessId}>
              <Link href={`/${locale}/cabinet/courses/${row.productId}`} className={`${ADMIN_TILE} block`}>
                <span className="block truncate text-[15px] font-semibold">{row.name}</span>
                <span className="block truncate text-[13px] text-muted">{row.companyName}</span>
                <span className="num mt-1 block text-[13px]">
                  {t(`state.${row.state}`)} · {t("lessons", { n: row.lessons, minutes: row.minutes })}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
