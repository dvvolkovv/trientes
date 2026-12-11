import { NextResponse } from "next/server";
import { csrfOk } from "@/lib/csrf";
import { readOwnerKey } from "@/lib/shop-orders/owner";
import { attachInvoice } from "@/lib/shop-orders/store";

export const dynamic = "force-dynamic";

const STATUS: Record<string, number> = {
  bad_body: 400,
  bad_invoice: 400,
  no_owner: 403,
  bad_csrf: 403,
  not_found: 404,
  already_attached: 409,
  taken: 409,
  link_mismatch: 409,
  unit_mismatch: 409,
  amount_mismatch: 409,
  not_new: 409,
  service_silent: 503,
};

/**
 * Привязать счёт к заказу (задание, § 2.4).
 *
 * Браузер присылает только номер счёта; `link.id`, единицу, сумму и статус сервер
 * спрашивает у службы **сам**. Принимается запрос лишь от той сессии или куки, что
 * завела заказ, и лишь с токеном, выведенным из её же ключа.
 */
export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "bad_body" }, { status: 400 });
  }
  const number = typeof body.order === "string" ? body.order : null;
  const invoice = typeof body.invoice === "string" ? body.invoice : null;
  const csrf = typeof body.csrf === "string" ? body.csrf : null;
  if (!number || !invoice) return NextResponse.json({ error: "bad_body" }, { status: 400 });

  const ownerKey = await readOwnerKey();
  if (!ownerKey) return NextResponse.json({ error: "no_owner" }, { status: 403 });
  if (!csrfOk(ownerKey, csrf)) return NextResponse.json({ error: "bad_csrf" }, { status: 403 });

  const res = await attachInvoice({ number, invoice, ownerKey });
  if (!res.ok) return NextResponse.json({ error: res.reason }, { status: STATUS[res.reason] ?? 400 });
  return NextResponse.json({ ok: true, payUrl: res.payUrl, status: res.status });
}
