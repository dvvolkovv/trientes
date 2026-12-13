"use client";

import { PAY_LINK_API } from "@/lib/pay-link/service";

/**
 * Путь оплаты у службы (слайс FU) — один на «Купить» и на оплату записи занятия (FZ).
 *
 * Порядок шагов — весь его смысл, и вторая копия разошлась бы с первой (правило BI):
 *
 *   1. заказ заводит **наш сервер** (номер ссылки, сумма и единица берутся из базы);
 *   2. черновик счёта берёт **браузер покупателя** — у службы три живых черновика на
 *      адрес, и сервер сайта сжёг бы их за всех разом (задание FU, § 0);
 *   3. привязку счёта к заказу делает снова **сервер**, спрашивая службу сам: номеру,
 *      сумме и единице, пришедшим из браузера, веры нет.
 */
export type PayFlowOutcome = { ok: true; number: string } | { ok: false; key: string; values?: Record<string, string> };

export async function runPayFlow(
  body: { productId: string; companyId: string } | { bookingId: string },
): Promise<PayFlowOutcome> {
  let made: Response;
  try {
    made = await fetch("/api/shop-order", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, key: "error.offline" };
  }
  const order = (await made.json().catch(() => ({}))) as {
    ok?: boolean;
    number?: string;
    linkId?: string;
    amount?: string;
    csrf?: string;
    error?: string;
  };
  if (!made.ok || !order.ok || !order.number || !order.linkId || !order.csrf) {
    return { ok: false, key: `error.${order.error ?? "failed"}` };
  }

  // Черновик счёта — прямой запрос браузера в службу. Сумму она берёт из тела; у ссылки
  // с точной суммой тело не нужно, но наша сумма точная всегда.
  let draft: Response;
  try {
    draft = await fetch(`${PAY_LINK_API}/link/${order.linkId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amount: order.amount }),
    });
  } catch {
    return { ok: false, key: "error.offline" };
  }
  const made2 = (await draft.json().catch(() => ({}))) as {
    invoice?: string;
    code?: string;
    min?: string;
    max?: string;
  };
  if (!draft.ok || !made2.invoice) return serviceWords(made2.code, made2.min, made2.max);

  let attached: Response;
  try {
    attached = await fetch("/api/shop-order/attach", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ order: order.number, invoice: made2.invoice, csrf: order.csrf }),
    });
  } catch {
    return { ok: false, key: "error.offline" };
  }
  const done = (await attached.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!attached.ok || !done.ok) return { ok: false, key: `error.${done.error ?? "failed"}` };
  return { ok: true, number: order.number };
}

/** Отказ службы её словами: сумма ниже или выше предела, частота, выключенная ссылка. */
function serviceWords(code?: string, min?: string, max?: string): PayFlowOutcome {
  if (code === "amount-below-min" && min) return { ok: false, key: "error.belowMin", values: { min } };
  if (code === "amount-above-max" && max) return { ok: false, key: "error.aboveMax", values: { max } };
  if (code === "too-many-requests") return { ok: false, key: "error.tooManyService" };
  if (code === "unavailable") return { ok: false, key: "error.unavailable" };
  if (code === "not-found") return { ok: false, key: "error.linkMissing" };
  return { ok: false, key: "error.failed" };
}
