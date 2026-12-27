import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { auth } from "@/auth";
import { clientIp } from "@/lib/client-ip";
import { BUYER_COOKIE, BUYER_COOKIE_MAX_AGE, newBuyerKey, ownerCsrf, readOwnerKey } from "@/lib/shop-orders/owner";
import { createShopOrder } from "@/lib/shop-orders/store";
import { readPayableBooking } from "@/lib/classes/pay-read";

export const dynamic = "force-dynamic";

const STATUS: Record<string, number> = {
  bad_body: 400,
  booking_not_found: 404,
  booking_not_payable: 409,
  offer_unavailable: 404,
  no_pay_link: 409,
  unit_unsupported: 409,
  price_not_public: 409,
  needs_booking: 409,
  needs_login: 401,
  too_many: 429,
  no_secret: 500,
};

/**
 * Завести заказ на одну позицию (слайс FU, задание § 2.2).
 *
 * Номер ссылки оплаты, сумма и единица берутся **на сервере из базы**; всё, что
 * прислал браузер, — это товар и продавец. Гостю здесь же выдаётся кука владельца:
 * cookie пишут только маршруты и действия, а заказ должен принадлежать тому, кто его
 * создал.
 */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "bad_body" }, { status: 400 });
  }
  const productId = typeof body.productId === "string" ? body.productId : null;
  const companyId = typeof body.companyId === "string" ? body.companyId : null;
  const bookingId = typeof body.bookingId === "string" ? body.bookingId : null;
  if (!bookingId && (!productId || !companyId)) return NextResponse.json({ error: "bad_body" }, { status: 400 });

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;

  // Оплата записи на занятие (слайс FZ): заказ заводится **по записи**, а товар, продавец
  // и сумма берутся из неё же — браузеру тут верить нечему, кроме номера записи. Запись
  // чужая или оплаты не ждёт — отказ вслух, а не тихий заказ ни на что.
  let forBooking: { id: string; amount: string; currency: string } | null = null;
  let bookingProductId = productId;
  let bookingCompanyId = companyId;
  if (bookingId) {
    if (!userId) return NextResponse.json({ error: "booking_not_found" }, { status: 404 });
    const payable = await readPayableBooking(bookingId, userId);
    if (!payable) return NextResponse.json({ error: "booking_not_found" }, { status: 404 });
    if (!payable.ok) return NextResponse.json({ error: "booking_not_payable" }, { status: 409 });
    forBooking = { id: payable.id, amount: payable.amount, currency: payable.currency };
    bookingProductId = payable.productId;
    bookingCompanyId = payable.companyId;
  }
  if (!bookingProductId || !bookingCompanyId) return NextResponse.json({ error: "bad_body" }, { status: 400 });

  // Ключ владельца: сеанс вошедшего или своя кука гостя. Новую куку ставим здесь же.
  let ownerKey = await readOwnerKey();
  let freshBuyer: string | null = null;
  if (!ownerKey) {
    freshBuyer = newBuyerKey();
    ownerKey = `b:${freshBuyer}`;
  }

  const csrf = ownerCsrf(ownerKey);
  // Нет секрета — отказываем, а не пропускаем (правило `csrfOk`): привязку счёта без
  // токена всё равно нечем будет проверить.
  if (!csrf) return NextResponse.json({ error: "no_secret" }, { status: 500 });

  const res = await createShopOrder({
    productId: bookingProductId,
    companyId: bookingCompanyId,
    ownerKey,
    userId,
    ip: clientIp(req),
    forBooking,
  });
  if (!res.ok) return NextResponse.json({ error: res.reason }, { status: STATUS[res.reason] ?? 400 });

  if (freshBuyer) {
    const jar = await cookies();
    jar.set(BUYER_COOKIE, freshBuyer, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: BUYER_COOKIE_MAX_AGE,
    });
  }

  return NextResponse.json({
    ok: true,
    number: res.order.number,
    // Номер ссылки отдаём затем, что черновик счёта создаёт **браузер** покупателя: у
    // службы три живых черновика на адрес, и сервер сайта сжёг бы их за всех разом.
    linkId: res.order.linkId,
    amount: res.order.amount,
    unit: res.order.unit,
    csrf,
  });
}
