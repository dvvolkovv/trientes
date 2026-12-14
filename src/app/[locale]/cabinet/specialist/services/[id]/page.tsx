import { notFound } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { ServiceForm } from "@/components/specialist/service-form";
import { readOwnService } from "@/lib/specialists/service-read";
import { allowedCompanyIds } from "@/app/actions/specialist-services";
import { prisma } from "@/lib/prisma";
import { defaultAvailability } from "@/lib/specialists/availability";

export const dynamic = "force-dynamic";

/**
 * Заведение и правка направления (слайс GF).
 *
 * Адрес один на обе двери: `new` — новое, номер — правка. Второй страницы под
 * создание не заводим (правило BW), а чужое направление читается как
 * несуществующее — 404, а не «нет права»: иначе имя соседа светилось бы в
 * хлебных крошках (правило DH).
 */
export default async function CabinetServicePage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, `/cabinet/specialist/services/${id}`);
  const t = await getTranslations();

  const isNew = id === "new";
  const card = isNew ? null : await readOwnService(user.id, id);
  if (!isNew && !card) notFound();

  const allowed = await allowedCompanyIds(user.id);
  const companies = allowed.length
    ? (
        await prisma.company.findMany({
          where: { id: { in: allowed } },
          select: { id: true, displayName: true },
        })
      ).map((c) => ({ id: c.id, name: c.displayName }))
    : [];

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={isNew ? t("cabinetSpecialist.service.newTitle") : t("cabinetSpecialist.service.editTitle")}
      backLabel={t("cabinet.hub.back")}
    >
      <p className="mb-4 text-[13px] text-muted">{t("cabinetSpecialist.service.intro")}</p>
      <ServiceForm
        locale={locale}
        id={card?.id ?? null}
        status={card?.status ?? "HIDDEN"}
        companies={companies}
        initial={{
          skill: card?.skill ?? "handyman",
          title: card?.title ?? "",
          about: card?.about ?? "",
          priceText: card?.priceText ?? "",
          onsite: card?.onsite ?? true,
          atPlace: card?.atPlace ?? false,
          online: card?.online ?? false,
          zone: {
            zoneLat: card?.zoneLat ?? null,
            zoneLon: card?.zoneLon ?? null,
            zoneLabel: card?.zoneLabel ?? "",
            radiusKm: card?.radiusKm ?? 5,
          },
          availability: card?.availability ?? defaultAvailability(),
          asSelf: card?.asSelf ?? true,
          companyIds: card ? card.companies.map((c) => c.id) : [],
        }}
      />
    </CabinetSectionShell>
  );
}
