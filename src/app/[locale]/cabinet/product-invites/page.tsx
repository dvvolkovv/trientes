import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { readMyProductInvites } from "@/lib/products/member-read";
import { ProductInviteInbox } from "@/components/product/invite-inbox";
import { intlLocale } from "@/lib/locales";

export const dynamic = "force-dynamic";

/**
 * Приглашения в участники паспорта глазами приглашённого (слайс ED, ТЗ WPP 6).
 *
 * Своя страница, а не карточка внутри `/cabinet/companies`: приглашение адресовано
 * человеку, а не предприятию, и принимая, он ещё только выбирает, каким предприятием
 * войти. Прецедент приёма — приглашения в команду (DD), но там выбора нет: предприятие
 * названо самим приглашением.
 */
export default async function ProductInvitesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/product-invites");
  const t = await getTranslations();
  const invites = await readMyProductInvites(user.id);

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={t("cabinetProductInvites.title")}
      backLabel={t("cabinet.hub.back")}
    >
      <p className="mb-4 text-[13px] text-muted">{t("cabinetProductInvites.intro")}</p>
      {invites.length === 0 ? (
        <p className="text-[13px] text-muted">{t("cabinetProductInvites.empty")}</p>
      ) : (
        <ProductInviteInbox
          locale={locale}
          invites={invites.map((i) => ({
            id: i.id,
            productName: i.productName,
            productSlug: i.productSlug,
            published: i.published,
            blocks: i.blocks,
            stewardName: i.stewardName,
            invitedByName: i.invitedByName,
            expiresAt: i.expiresAt.toLocaleDateString(intlLocale(locale)),
            companies: i.companies,
          }))}
        />
      )}
    </CabinetSectionShell>
  );
}
