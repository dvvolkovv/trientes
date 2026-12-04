import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { ActivateForm } from "@/components/passes/activate-form";
import { ADMIN_COLUMN } from "@/lib/admin-ui";

export const dynamic = "force-dynamic";

/**
 * Активация абонемента по коду из письма (слайс DJ).
 *
 * Вход обязателен: абонемент некуда положить, а на карточке неоткуда взять имя владельца
 * — «тот, кто им владеет» это имя активировавшего (просьба владельца). Не вошедшего ведём
 * на вход с `?next=`, сохраняя набранный код: заставить набирать его дважды нельзя.
 */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function PassActivatePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ code?: string }>;
}) {
  const { locale } = await params;
  const { code } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations("passes.activate");

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) {
    const next = code
      ? `/${locale}/pass/activate?code=${encodeURIComponent(code)}`
      : `/${locale}/pass/activate`;
    redirect(`/${locale}/login?next=${encodeURIComponent(next)}`);
  }

  return (
    <main className={`${ADMIN_COLUMN} max-w-[520px] py-10`}>
      <h1 className="mb-1 text-[26px] font-bold tracking-[-0.02em]">{t("title")}</h1>
      <p className="mb-6 text-sm text-muted">{t("subtitle")}</p>
      <ActivateForm locale={locale} initialCode={code} />
      <p className="mt-6 text-[13px]">
        <Link href={`/${locale}/cabinet/passes`} className="text-muted underline">
          {t("myPasses")}
        </Link>
      </p>
    </main>
  );
}
