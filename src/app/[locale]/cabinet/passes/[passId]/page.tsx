import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { passCheckUrl, passTokenFor } from "@/lib/passes/code";
import { readHolderPass } from "@/lib/passes/read";
import { PassCardBlock } from "@/components/passes/pass-card-block";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Карточка абонемента глазами владельца: та самая «дизайнерская карточка с QR» из просьбы.
 *
 * Адрес QR постоянный (он выводится из номера записи и секрета приложения): пропуск
 * показывают в зале каждый раз, и скриншот, сделанный заранее, обязан работать.
 */
export default async function MyPassPage({
  params,
}: {
  params: Promise<{ locale: string; passId: string }>;
}) {
  const { locale, passId } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("passes");
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) redirect(`/${locale}/login?next=${encodeURIComponent(`/${locale}/cabinet/passes/${passId}`)}`);

  const pass = await readHolderPass(userId, passId);
  if (!pass) notFound();
  const live = pass.visits.filter((v) => !v.revertedAt);

  return (
    <main className={`${ADMIN_COLUMN} max-w-[560px] py-8`}>
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="mb-4 text-xs text-muted">
        <Link href={`/${locale}/cabinet/passes`} className="hover:text-foreground">
          {t("mine.title")}
        </Link>
      </nav>

      <PassCardBlock pass={pass} locale={locale} qrText={passCheckUrl(locale, passTokenFor(pass.id))} />

      {pass.state === "CANCELLED" && pass.cancelReason ? (
        <p className="mt-4 rounded-md border border-hairline p-3 text-[13px] text-muted">
          {t("cancelledWith", { reason: pass.cancelReason })}
        </p>
      ) : null}

      <p className="mt-4 text-center text-[12px] text-muted">{t("payOutside")}</p>

      <section className="mt-8">
        <h2 className="mb-2 text-xs uppercase tracking-[0.2em] text-muted">
          {t("history.heading", { count: live.length })}
        </h2>
        {live.length === 0 ? (
          <p className="text-sm text-muted">{t("history.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {live.map((v) => (
              <li key={v.id} className="rounded-[18px] border border-hairline bg-card p-3">
                <span className="num block text-[13px] font-semibold">
                  {new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(v.at)}
                </span>
                <span className="block text-[12px] text-muted">
                  {v.slotProductName ?? t("history.atDoor")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="mt-6 text-[13px]">
        <Link href={`/${locale}/product/${pass.productSlug}`} className="text-muted underline">
          {t("openPassport")}
        </Link>
      </p>
    </main>
  );
}
