import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { MiniForm } from "@/components/mini/mini-form";
import { emptyMiniValues } from "@/lib/mini/form-values";
import { pickLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Мастер мини-паспорта — три шага ТЗ 20.1. Второй двери к заведению нет (правило BW):
 * кнопка «Разместить» в разделе ведёт сюда, а полной формы «всё сразу» у объявления не
 * существует вовсе — у него и полей-то на три шага.
 */
export default async function NewMiniPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/mini/new");
  const t = await getTranslations();

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={t("cabinetMini.createTitle")}
      backLabel={t("cabinetMini.title")}
      backHref={`/${locale}/cabinet/mini`}
    >
      <p className="mb-4 text-[13px] text-muted">{t("cabinetMini.createIntro")}</p>
      <MiniForm
        locale={locale}
        miniId={null}
        initial={emptyMiniValues()}
        published={false}
        assistLanguage={pickLocale(user.preferredLocale)}
      />
    </CabinetSectionShell>
  );
}
