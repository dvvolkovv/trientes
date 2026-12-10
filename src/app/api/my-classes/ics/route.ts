import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { getTranslations } from "next-intl/server";
import { prisma } from "@/lib/prisma";
import { bookingIcsFilename, bookingsIcs, type BookingIcsRow } from "@/lib/classes/booking-ics";
import { bringWithOf } from "@/lib/classes/read";
import { pickLocale } from "@/lib/locales";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SITE = (process.env.PUBLIC_ORIGIN ?? "https://trientes.org").replace(/\/+$/, "");

/**
 * Мои занятия файлом календаря (слайс FI).
 *
 * **Дверь одна, параметр сужает:** без параметров уходят все будущие записи, `?booking=`
 * — одна (правило BW о двух дверях к одному). Своему сеансу и только ему: это его
 * записи, а в файле стоит место и время, по которым человека можно встретить.
 *
 * Прошедшие записи в общий файл не идут: календарь — план, а не история. Отменённое
 * занятие и снятая запись события не дают вовсе.
 */
export async function GET(req: NextRequest) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const bookingId = req.nextUrl.searchParams.get("booking");
  const now = new Date();
  const rows = await prisma.classBooking.findMany({
    where: {
      userId,
      status: "BOOKED",
      ...(bookingId ? { id: bookingId } : { slot: { startsAt: { gt: now } } }),
      slot: { status: "SCHEDULED", ...(bookingId ? {} : { startsAt: { gt: now } }) },
    },
    orderBy: [{ slot: { startsAt: "asc" } }],
    take: 200,
    select: {
      id: true,
      slot: {
        select: {
          startsAt: true,
          endsAt: true,
          timezone: true,
          online: true,
          point: { select: { name: true, city: true } },
          product: { select: { name: true, attributes: true, parent: { select: { attributes: true } } } },
        },
      },
    },
  });

  // Язык файла — язык кабинета человека: календарь он откроет у себя, а не на нашей
  // странице (прецедент письма сброса пароля и вестей занятий DZ).
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { preferredLocale: true } });
  const locale = pickLocale(me?.preferredLocale ?? null);
  const t = await getTranslations({ locale, namespace: "classes" });

  const items: BookingIcsRow[] = rows.map((row) => ({
    bookingId: row.id,
    name: row.slot.product.name,
    startsAt: row.slot.startsAt,
    endsAt: row.slot.endsAt,
    timezone: row.slot.timezone,
    place: row.slot.point
      ? [row.slot.point.name, row.slot.point.city].filter(Boolean).join(", ")
      : null,
    online: row.slot.online,
    bringWith: bringWithOf(row.slot.product),
    userId,
  }));

  const body = bookingsIcs(
    items,
    {
      calendarName: t("ics.calendarName"),
      online: t("online"),
      bringWith: (value) => t("bringWith", { value }),
    },
    now,
    `${SITE}/${locale}/cabinet/classes`,
  );
  // Ни одного события — это не пустой файл, а честный отказ: пустой календарь человек
  // прочтёт как сбой службы (правило `hoursIcs`).
  if (!body) return NextResponse.json({ error: "no_events" }, { status: 404 });

  return new NextResponse(body, {
    status: 200,
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": `attachment; filename="${bookingIcsFilename(bookingId)}"`,
      "cache-control": "no-store",
    },
  });
}
