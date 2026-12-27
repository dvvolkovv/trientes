import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { getViewerCompanyById, canEditSection, canSeeSection } from "@/lib/business";
import { prisma } from "@/lib/prisma";
import { pointScopeAllows } from "@/lib/company-team/permissions";
import { allTimezones } from "@/lib/timezones";
import { isSchedulable } from "@/lib/products/kinds";
import { readCompanySchedule } from "@/lib/classes/read";
import { selfWorkSections } from "@/lib/cabinet/self-work";
import { formatSlotTime, seatsLeft } from "@/lib/classes/rules";
import { slotLocalDay } from "@/lib/classes/range";
import { ScanTicketButton } from "@/components/classes/scan-ticket";
import { CabinetBackButton } from "@/components/cabinet/back-button";
import { SlotForm, type ClassOfferOption } from "@/components/classes/slot-form";
import { capacityFromAttributes } from "@/lib/classes/rules";
import { CancelClassRange } from "@/components/classes/cancel-range";

export const dynamic = "force-dynamic";

/**
 * Расписание занятий предприятия (слайс DI).
 *
 * Страницу видит носитель `classes: VIEW` **и назначенный инструктор без права вовсе** —
 * тогда ему показываются только его занятия (правило BF «без уровня видно и ведётся
 * только своё»): назначение, которого исполнитель не видит, не назначение.
 */
export default async function CompanyClassesPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("cabinetClasses");
  const { userId, company, permissions, pointScope } = await getViewerCompanyById(id);
  if (!userId) redirect(`/${locale}/login`);
  if (!company) notFound();

  const canSee = canSeeSection(permissions, "classes");
  const canEdit = canEditSection(permissions, "classes");
  // Инструктор без права видит своё: иначе поручение пропадает молча. Правило одно на
  // страницу и на плитку кабинета (слайс FI): вторая копия разошлась бы в том, кого пускать.
  const ledHere = canSee ? false : (await selfWorkSections(company.id, userId)).includes("classes");
  if (!canSee && !ledHere) notFound();
  const onlyMine = canSee ? null : userId;

  const [slots, offerRows, members] = await Promise.all([
    readCompanySchedule(company.id, { scope: pointScope, onlyMineUserId: onlyMine }),
    canEdit
      ? prisma.productOffer.findMany({
          where: { companyId: company.id, status: "ACTIVE" },
          select: {
            productId: true,
            // `attributes` — там живёт «мест в группе» шаблона рубрики (DX): его
            // подставляет новое занятие (слайс FV).
            product: { select: { name: true, kind: true, attributes: true } },
          },
          orderBy: [{ updatedAt: "desc" }],
          take: 100,
        })
      : [],
    canEdit
      ? prisma.companyMember.findMany({
          where: { companyId: company.id },
          select: { userId: true, user: { select: { name: true, username: true } } },
          take: 100,
        })
      : [],
  ]);

  // Залы: свои живые точки, сужённые участком сотрудника (BE).
  const points = canEdit
    ? await prisma.companyPoint.findMany({
        where: { companyId: company.id, status: "APPROVED", deletedAt: null, suspendedAt: null },
        select: { id: true, name: true, timezone: true },
        take: 50,
      })
    : [];
  const places = points
    .filter((p) => pointScopeAllows(pointScope, p.id))
    .map((p) => ({ pointId: p.id, name: p.name, timezone: p.timezone }));

  // В форму идут занятия и (слайс JF) услуга с арендой — у них время приёма по одному
  // месту; у товара наличие считает полка (правило типа позиции DG).
  const offers: ClassOfferOption[] = offerRows
    .filter((o) => isSchedulable(o.product.kind))
    .map((o) => ({
      productId: o.productId,
      name: o.product.name,
      places,
      defaultCapacity: capacityFromAttributes(o.product.attributes),
    }));

  // Ждущие места (слайс EA) — одним `groupBy` на экран, а не запросом на строку (дефект
  // производительности AD).
  const waitRows = slots.length
    ? await prisma.classWaitlist.groupBy({
        by: ["slotId"],
        where: { slotId: { in: slots.map((s) => s.id) }, status: { in: ["WAITING", "OFFERED"] } },
        _count: { _all: true },
      })
    : [];
  const waitingOf = new Map(waitRows.map((w) => [w.slotId, w._count._all]));

  const listed = company.status === "APPROVED" && !company.suspendedAt;
  const base = `/${locale}/cabinet/companies/${company.id}`;
  // Сегодняшние занятия — по локальному дню самого занятия, а не по дню смотрящего.
  const now = new Date();
  const today = slots.filter((s) => slotLocalDay(s.startsAt, s.timezone) === slotLocalDay(now, s.timezone));

  return (
    <main className="mx-auto max-w-[900px] px-4 py-10 md:px-12">
      <div className="mb-4">
        <CabinetBackButton locale={locale} />
      </div>
      <nav className="mb-6 text-xs text-muted">
        <Link href={base} className="hover:text-foreground">
          {company.displayName}
        </Link>
        <span className="mx-2">/</span>
        <span>{t("title")}</span>
      </nav>

      <header className="mb-6">
        <h1 className="mb-1 text-[28px] font-bold tracking-[-0.02em]">{t("title")}</h1>
        <p className="text-sm text-muted">{t("subtitle")}</p>
      </header>

      {!canSee ? <p className="mb-6 text-sm text-muted">{t("onlyMine")}</p> : null}
      {!listed ? (
        <p className="mb-6 rounded-md border border-hairline p-3 text-sm text-muted">{t("notListed")}</p>
      ) : null}

      {/* «Занятия сегодня» (слайс HP, ТЗ «путь тренера», пункт 1) — группа этого же
          списка, а не вторая страница (правило BW о двух дверях): тот же гейт, та же
          выборка. День считается **в поясе занятия** (разборы BN, DI, CL): у студии в
          Вене и у онлайн-занятия с поясом Праги «сегодня» своё. */}
      {today.length > 0 ? (
        <section className="mb-8">
          <h2 className="mb-3 text-xs uppercase tracking-[0.2em] text-muted">{t("todayHeading")}</h2>
          <ul className="flex flex-col gap-3">
            {today.map((slot) => {
              const when = formatSlotTime(slot, locale);
              return (
                <li key={slot.id} className="rounded-[18px] border border-hairline bg-card p-4">
                  <Link href={`${base}/classes/${slot.id}`} className="block">
                    <div className="num text-[17px] font-bold">{when.time}</div>
                    <div className="mt-1 truncate text-[14px]">{slot.productName}</div>
                    <div className="text-[12px] text-muted">
                      {slot.online ? t("online") : (slot.placeName ?? "—")}
                      {` · `}
                      {slot.capacity === null
                        ? t("seatsUnlimited", { booked: slot.bookedSeats })
                        : t("seats", { booked: slot.bookedSeats, capacity: slot.capacity, left: seatsLeft(slot) ?? 0 })}
                    </div>
                  </Link>
                  {slot.status === "SCHEDULED" ? (
                    <div className="mt-3">
                      <ScanTicketButton slotId={slot.id} locale={locale} />
                    </div>
                  ) : (
                    <p className="mt-2 text-[12.5px] text-muted">{t("cancelled")}</p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {slots.length === 0 ? (
        <p className="mb-8 text-sm text-muted">{t("empty")}</p>
      ) : (
        <ul className="mb-8 flex flex-col gap-2">
          {slots.map((slot) => {
            const when = formatSlotTime(slot, locale);
            return (
              <li key={slot.id} className="rounded-[18px] border border-hairline bg-card p-3">
                <Link href={`${base}/classes/${slot.id}`} className="block">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="num text-sm font-semibold">
                      {when.day} · {when.time}
                    </span>
                    <span className="num text-[13px]">
                      {slot.status === "CANCELLED"
                        ? t("cancelled")
                        : slot.capacity === null
                          ? t("seatsUnlimited", { booked: slot.bookedSeats })
                          : t("seats", { booked: slot.bookedSeats, capacity: slot.capacity, left: seatsLeft(slot) ?? 0 })}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-[13px]">{slot.productName}</div>
                  <div className="text-[11px] text-muted">
                    {slot.online ? t("online") : (slot.placeName ?? "—")}
                    {slot.instructorName ? ` · ${slot.instructorName}` : ""}
                    {` · ${slot.timezone}`}
                    {waitingOf.get(slot.id) ? ` · ${t("waiting", { count: waitingOf.get(slot.id) ?? 0 })}` : ""}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {/* Исключения серии (слайс EA): «с 24 по 31 декабря занятий нет» — одно действие,
          один период, одна причина и одна весть человеку. Галочки у каждого занятия
          отвергнуты: при потолке 200 слотов отпуск на две недели это сорок галочек. */}
      {canEdit && offers.length > 0 ? (
        <div className="mb-8">
          <CancelClassRange
            companyId={company.id}
            products={offers.map((o) => ({ id: o.productId, name: o.name }))}
          />
        </div>
      ) : null}

      {canEdit ? (
        <section className="rounded-[22px] border border-hairline bg-card p-4">
          <h2 className="mb-3 text-xs uppercase tracking-[0.2em] text-muted">{t("formHeading")}</h2>
          <SlotForm
            companyId={company.id}
            offers={offers}
            members={members.map((m) => ({
              userId: m.userId,
              label: m.user?.username ?? m.user?.name ?? m.userId,
            }))}
            timezones={allTimezones()}
            defaultTimezone={places.find((p) => p.timezone)?.timezone ?? "UTC"}
          />
        </section>
      ) : null}
    </main>
  );
}
