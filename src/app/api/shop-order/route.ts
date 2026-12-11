import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { auth } from "@/auth";
import { clientIp } from "@/lib/client-ip";
import { BUYER_COOKIE, BUYER_COOKIE_MAX_AGE, newBuyerKey, ownerCsrf, readOwnerKey } from "@/lib/shop-orders/owner";
import { createShopOrder } from "@/lib/shop-orders/store";

export const dynamic = "force-dynamic";

const STATUS: Record<string, number> = {
  bad_body: 400,
  offer_unavailable: 404,
  no_pay_link: 409,
  unit_unsupported: 409,
  price_not_public: 409,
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
  if (!productId || !companyId) return NextResponse.json({ error: "bad_body" }, { status: 400 });

  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;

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

  const res = await createShopOrder({ productId, companyId, ownerKey, userId, ip: clientIp(req) });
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
