import { setRequestLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_COLUMN } from "@/lib/admin-ui";
import { helpCard, helpTryHref, stepNumbers } from "@/lib/help/registry";
import { SpeakButton } from "@/components/product/speak-button";
import { HelpEnable } from "@/components/help/help-enable";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * Заголовок вкладки — имя самого раздела: корневой шаблон допишет «· Trientes».
 * Без этого справка на всех тринадцати языках носила бы общий заголовок сайта
 * (болезнь уборки AU).
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; key: string }>;
}) {
  const { locale, key } = await params;
  const card = helpCard(key);
  if (!card) return {};
  const tRoot = await getTranslations({ locale });
  const t = await getTranslations({ locale, namespace: "help" });
  const name = tRoot(card.labelKey as never) as string;
  return {
    title: t("pageTitle", { name }),
    description: t(`card.${card.key}.why` as never) as string,
  };
}

/**
 * Страница справки «ℹ Что это?» (ТЗ аналитика, раздел «Справка у каждой кнопки»).
 *
 * Страница, а не раскрывающийся ящик: ящик оставляет текст в разметке, а на хабе
 * плиток тридцать, и шесть строк прозы у каждой это сто восемьдесят строк в каждом
 * показе (уроки GO и GP о весе). Страницу к тому же можно переслать ссылкой.
 *
 * Видео ТЗ просит, и его здесь нет — сказано на самой странице, а не умолчано
 * (правило BI): службы «текст → запись экрана с подсветкой» не существует ни
 * одной, а своего обработчика видео на машине нет (правило BB).
 *
 * Озвучка — браузерным синтезом, как у паспорта (BB) и рекламы (BZ): бесплатно, на
 * языке страницы, и нет голоса под язык — кнопки нет вовсе. Серверный синтез (DL)
 * здесь не берём: 69 справок × 13 языков это тысяча платных вызовов и тысяча
 * файлов, которые надо гасить при каждой правке текста.
 */
export default async function HelpPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; key: string }>;
  searchParams: Promise<{ company?: string }>;
}) {
  const { locale, key } = await params;
  setRequestLocale(locale);
  const card = helpCard(key);
  if (!card) notFound();

  const { company } = await searchParams;
  const t = await getTranslations("help");
  const tRoot = await getTranslations();
  const companyId = typeof company === "string" && company.length > 0 ? company : null;

  // Имя раздела берём из той же строки, которой подписана плитка или шаг мастера:
  // второго названия одной вещи не заводим (болезнь BQ).
  const name = tRoot(card.labelKey as never) as string;
  const why = t(`card.${card.key}.why` as never) as string;
  const steps = stepNumbers(card).map((n) => t(`card.${card.key}.s${n}` as never) as string);
  const tryHref = helpTryHref(card, locale, companyId);

  // Владелец нужен только там, где справка сама включает модуль (ТЗ: функции с
  // согласием). Спрашиваем базу лишь в этом случае — лишний запрос на каждой
  // справке был бы платой ни за что (дефект AD).
  let ownerOfCompany = false;
  if (card.enablesModule && companyId) {
    const session = await auth();
    const userId = session?.user?.id;
    if (userId) {
      const member = await prisma.companyMember.findFirst({
        where: { companyId, userId, role: "OWNER" },
        select: { id: true },
      });
      ownerOfCompany = Boolean(member);
    }
  }

  const speakText = [name, why, ...steps].join(". ");

  return (
    <main className={`${ADMIN_COLUMN} py-6`}>
      <CabinetBackButton locale={locale} />
      <h1 className="text-[22px] font-bold leading-tight">{name}</h1>
      <p className="mt-3 text-[15px] leading-relaxed">{why}</p>

      <div className="mt-4">
        <SpeakButton
          text={speakText}
          lang={locale}
          label={t("listen")}
          stopLabel={t("stop")}
          className={ADMIN_BUTTON_SECONDARY}
        />
      </div>

      <h2 className="mt-6 text-[13px] font-bold uppercase tracking-wide text-muted">{t("how")}</h2>
      <ol className="mt-2 space-y-2">
        {steps.map((step, i) => (
          <li key={i} className="flex gap-3 text-[15px] leading-relaxed">
            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-card-alt text-[12px] font-bold">
              {i + 1}
            </span>
            <span className="min-w-0">{step}</span>
          </li>
        ))}
      </ol>

      {card.enablesModule ? (
        <HelpEnable
          moduleKey={card.enablesModule}
          companyId={companyId}
          ownerOfCompany={ownerOfCompany}
          title={t("consentTitle")}
          hint={t("consentHint")}
          enable={t("enable")}
          ownerOnly={t("enableOwnerOnly")}
        />
      ) : null}

      <div className="mt-7 grid gap-2 sm:grid-cols-2">
        {tryHref ? (
          <Link href={tryHref} className={ADMIN_BUTTON}>
            {t("try")}
          </Link>
        ) : null}
        <Link href={`/${locale}/cabinet/support`} className={ADMIN_BUTTON_SECONDARY}>
          {t("support")}
        </Link>
      </div>

      <p className="mt-6 text-[12.5px] leading-relaxed text-muted">{t("noVideo")}</p>
    </main>
  );
}
