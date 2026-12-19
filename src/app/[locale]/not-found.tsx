import { getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

/**
 * Страница «не найдено» на языке страницы.
 *
 * Без неё Next рисует свою: «This page could not be found» — и человек, который
 * весь сайт читает по-русски, получал английскую строку ровно там, где и без
 * того растерян (живой обход 19 декабря: `/ru/companies/<id>/terms` у
 * предприятия без правил продажи). Своя страница у карточки биржи уже была —
 * эта делает то же для всех остальных адресов отрезка локали.
 */
export default async function NotFound() {
  const locale = await getLocale();
  const t = await getTranslations({ locale, namespace: "common.notFound" });
  return (
    <main className="mx-auto w-full max-w-[560px] px-4 py-20 text-center">
      <h1 className="text-[24px] font-semibold">{t("title")}</h1>
      <p className="mt-3 text-[14px] leading-relaxed text-muted">{t("text")}</p>
      <Link href={`/${locale}`} className={`${ADMIN_BUTTON} mt-6 inline-flex w-auto px-5`}>
        {t("home")}
      </Link>
    </main>
  );
}
