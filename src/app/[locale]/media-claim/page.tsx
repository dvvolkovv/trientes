import type { Metadata } from "next";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { ADMIN_COLUMN } from "@/lib/admin-ui";
import { MediaClaimForm } from "@/components/media/claim-form";
import { coveredMediaPath } from "@/lib/media/rights";

export const dynamic = "force-dynamic";

type Params = { locale: string };
type Query = { a?: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "mediaClaim" });
  return {
    title: { absolute: `${t("title")} · Trientes` },
    description: t("subtitle"),
    // Форма жалобы поисковым машинам незачем: её открывают с самой страницы материала.
    robots: { index: false, follow: false },
  };
}

/**
 * Жалоба правообладателя на материал (ТЗ ядра 12.7, слайс EK).
 *
 * Одна дверь на все поверхности: адрес материала — поле формы, а ссылки со страниц
 * подставляют его параметром `?a=`. Своя кнопка у каждого кадра в каждой галерее
 * означала бы десяток дверей к одному действию (запрет BI о двух дверях).
 */
export default async function MediaClaimPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<Query>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { a } = await searchParams;
  const t = await getTranslations("mediaClaim");

  // Негодный адрес в ссылке — просто пустое поле: страница не ломается, человек наберёт
  // адрес руками (правило DC о выдуманном значении параметра).
  const initial = coveredMediaPath(a) ?? "";

  return (
    <main className={`${ADMIN_COLUMN} py-8`}>
      <h1 className="text-[22px] font-semibold tracking-tight">{t("title")}</h1>
      <p className="mt-1 text-[13px] text-muted">{t("subtitle")}</p>
      <p className="mt-3 rounded-[12px] border border-hairline bg-subtle/40 p-3 text-[12.5px] leading-snug">
        {t("howItWorks")}
      </p>
      <div className="mt-5">
        <MediaClaimForm initialPath={initial} />
      </div>
    </main>
  );
}
