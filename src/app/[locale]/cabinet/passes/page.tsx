import Link from "next/link";
import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { readHolderPasses } from "@/lib/passes/read";
import { visitsValue } from "@/components/passes/pass-card-block";
import { ActivateForm } from "@/components/passes/activate-form";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ADMIN_COLUMN, ADMIN_TILE } from "@/lib/admin-ui";

export const dynamic = "force-dynamic";

/**
 * «Мои абонементы» (слайс DJ): карточки покупателя и поле ввода кода активации — там же,
 * где абонементы и лежат. Отдельную дверь для кода мы всё равно держим (`/pass/activate`,
 * на неё ведёт ссылка из письма), но человек, уже вошедший в кабинет, ищет её здесь.
 */
export default async function MyPassesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("passes");
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) redirect(`/${locale}/login?next=${encodeURIComponent(`/${locale}/cabinet/passes`)}`);

  const passes = await readHolderPasses(userId);

  return (
    <main className={`${ADMIN_COLUMN} max-w-[720px] py-10`}>
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <header className="mb-6">
        <h1 className="mb-1 text-[28px] font-bold tracking-[-0.02em]">{t("mine.title")}</h1>
        <p className="text-sm text-muted">{t("mine.subtitle")}</p>
      </header>

      <section className="mb-8 rounded-[18px] border border-hairline bg-card p-4">
        <h2 className="mb-2 text-xs uppercase tracking-[0.2em] text-muted">{t("activate.title")}</h2>
        <ActivateForm locale={locale} />
      </section>

      {passes.length === 0 ? (
        <p className="text-sm text-muted">{t("mine.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {passes.map((pass) => (
            <li key={pass.id}>
              <Link href={`/${locale}/cabinet/passes/${pass.id}`} className={`${ADMIN_TILE} block`}>
                <span className="block truncate text-[15px] font-semibold">{pass.productName}</span>
                <span className="block truncate text-[13px] text-muted">{pass.companyName}</span>
                <span className="num mt-1 block text-[13px]">
                  {t(`state.${pass.state}`)} · {visitsValue(pass, t)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
