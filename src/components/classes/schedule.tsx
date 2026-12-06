import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { readProductSchedule } from "@/lib/classes/read";
import { formatSlotTime, MAX_USER_FUTURE_BOOKINGS } from "@/lib/classes/rules";
import { BookSlotButton } from "@/components/classes/book-button";
import { readUsablePassesForProduct } from "@/lib/passes/read";

/**
 * Раздел «Расписание и запись» на паспорте занятия (слайс DI, ТЗ WPP 11).
 *
 * Отдельный раздел, а не строка в «где взять»: там названа цена и место продавца, а
 * здесь — когда это ведут и сколько осталось мест. Для занятия расписание и есть
 * наличие (ТЗ 7), поэтому пустое расписание говорит это словами, а не прячется: «нет
 * опубликованных занятий» — честный ответ, а молчание читалось бы как «тут ничего нет».
 */
export async function ClassSchedule({
  productId,
  slug,
  locale,
}: {
  productId: string;
  slug: string;
  locale: string;
}) {
  const t = await getTranslations("classes");
  const { slots, more } = await readProductSchedule(productId);
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;

  // Свои записи и общее число будущих — одним запросом на весь раздел, а не на строку.
  const [mine, futureCount] = userId
    ? await Promise.all([
        prisma.classBooking.findMany({
          where: { userId, slotId: { in: slots.map((s) => s.id) }, status: { not: "CANCELLED" } },
          select: { slotId: true },
        }),
        prisma.classBooking.count({
          where: { userId, status: "BOOKED", slot: { startsAt: { gt: new Date() }, status: "SCHEDULED" } },
        }),
      ])
    : [[], 0];
  const booked = new Set(mine.map((b) => b.slotId));

  // Годные абонементы человека на это занятие (слайс DJ, ТЗ 11 «оплачивает или списывает
  // с абонемента»). Читаются один раз на раздел: предприятие у слотов одного предложения
  // одно, и запрос на строку был бы тем же дефектом, что в AD.
  const companyId = slots[0]?.companyId ?? null;
  const passes =
    userId && companyId
      ? await readUsablePassesForProduct({ userId, companyId, productId })
      : [];
  const passOptions = passes.map((p) => ({
    id: p.id,
    label:
      p.totalVisits === null
        ? `#${p.number} ${p.productName}`
        : `#${p.number} ${p.productName} · ${p.visitsLeft}`,
  }));

  return (
    <section className="mt-10">
      <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("heading")}</h2>
      {slots.length === 0 ? (
        <p className="text-sm text-muted border border-hairline rounded-lg p-4">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {slots.map((slot) => {
            const when = formatSlotTime(slot, locale);
            const blocked = !userId
              ? "sign_in"
              : booked.has(slot.id)
                ? "already_booked"
                : slot.seatsLeft !== null && slot.seatsLeft <= 0
                  ? "slot_full"
                  : futureCount >= MAX_USER_FUTURE_BOOKINGS
                    ? "too_many"
                    : null;
            return (
              <li key={slot.id} className="rounded-[18px] border border-hairline bg-card p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="num text-[15px] font-semibold">
                    {when.day} · {when.time}
                  </p>
                  <p className="num text-sm">
                    {slot.price} {slot.currency}
                  </p>
                </div>
                <p className="text-[12px] text-muted mt-1">{t("inTimezone", { tz: slot.timezone })}</p>
                <p className="text-sm mt-2">
                  {slot.online ? (
                    t("online")
                  ) : slot.pointId ? (
                    <Link href={`/${locale}/crypto-map?point=${slot.pointId}`} className="text-accent">
                      {slot.placeName}
                      {slot.placeCity ? ` · ${slot.placeCity}` : ""}
                    </Link>
                  ) : (
                    (slot.placeName ?? "—")
                  )}
                </p>
                {/* Онлайн live (слайс DZ): платформа и правило раскрытия названы публично,
                    а самой ссылки здесь нет — она есть сама услуга, и записавшийся берёт
                    её в своём кабинете. */}
                {slot.live ? (
                  <p className="text-[12.5px] text-muted mt-1">
                    {slot.live.platformLabel ? `${slot.live.platformLabel} · ` : ""}
                    {slot.live.hasUrl
                      ? t("live.publicHint", { min: slot.live.opensMin })
                      : t("live.publicNoLink")}
                  </p>
                ) : null}
                <p className="text-[13px] text-muted mt-1">
                  <Link href={`/${locale}/companies/${slot.companyId}`} className="hover:text-foreground">
                    {slot.companyName}
                  </Link>
                  {slot.instructorName ? (
                    <>
                      {" · "}
                      {slot.instructorUsername ? (
                        <Link href={`/${locale}/pro/${slot.instructorUsername}`} className="text-accent">
                          {slot.instructorName}
                        </Link>
                      ) : (
                        slot.instructorName
                      )}
                    </>
                  ) : null}
                </p>
                {slot.note ? <p className="text-[13px] mt-2 whitespace-pre-line">{slot.note}</p> : null}
                <p className="num text-[13px] mt-2">
                  {slot.seatsLeft === null
                    ? t("seatsAny")
                    : slot.seatsLeft > 0
                      ? t("seatsLeft", { left: slot.seatsLeft, capacity: slot.capacity ?? 0 })
                      : t("seatsNone")}
                </p>
                <div className="mt-3">
                  {blocked === "sign_in" ? (
                    <Link
                      href={`/${locale}/login?next=/${locale}/product/${slug}`}
                      className="text-sm text-accent"
                    >
                      {t("book.blocked.sign_in")}
                    </Link>
                  ) : (
                    <BookSlotButton
                      slotId={slot.id}
                      locale={locale}
                      disabledReason={blocked}
                      passes={passOptions}
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {more > 0 ? <p className="text-[12px] text-muted mt-3">{t("more", { count: more })}</p> : null}
      {/* Денег тут нет, и это сказано прямо: место занимается, платит человек у продавца. */}
      <p className="text-[12px] text-muted mt-3">{t("payNote")}</p>
    </section>
  );
}
