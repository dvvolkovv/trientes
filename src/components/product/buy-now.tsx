"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { PAY_LINK_API } from "@/lib/pay-link/service";

/**
 * «Купить» у позиции (слайс FU, задание § 2).
 *
 * Порядок шагов — весь смысл компонента, и он такой, а не короче, по трём причинам:
 *
 *   1. заказ заводит **наш сервер** (номер ссылки, сумма и единица берутся из базы);
 *   2. черновик счёта берёт **браузер покупателя** — у службы три живых черновика на
 *      адрес, и сервер сайта сжёг бы их за всех разом (задание, § 0);
 *   3. привязку счёта к заказу делает снова **сервер**, спрашивая службу сам: номеру,
 *      сумме и единице, пришедшим из браузера, веры нет.
 *
 * Отказы службы показываем **её словами** (её код), а не «что-то пошло не так»: человек
 * должен понимать, почему не вышло (правило BG о погасшей кнопке).
 */
export function BuyNow({
  productId,
  companyId,
  className,
  compact = false,
}: {
  productId: string;
  companyId: string;
  className?: string;
  compact?: boolean;
}) {
  const t = useTranslations("products.buyNow");
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const made = await fetch("/api/shop-order", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productId, companyId }),
      });
      const order = (await made.json()) as {
        ok?: boolean;
        number?: string;
        linkId?: string;
        amount?: string;
        csrf?: string;
        error?: string;
      };
      if (!made.ok || !order.ok || !order.number || !order.linkId || !order.csrf) {
        setError(t(`error.${order.error ?? "failed"}`));
        return;
      }

      // Черновик счёта — прямой запрос браузера в службу. Сумму она берёт из тела;
      // у ссылки с точной суммой тело не нужно, но наша сумма точная всегда.
      const draft = await fetch(`${PAY_LINK_API}/link/${order.linkId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amount: order.amount }),
      });
      const made2 = (await draft.json().catch(() => ({}))) as {
        invoice?: string;
        code?: string;
        min?: string;
        max?: string;
      };
      if (!draft.ok || !made2.invoice) {
        setError(serviceWords(t, made2.code, made2.min, made2.max));
        return;
      }

      const attached = await fetch("/api/shop-order/attach", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ order: order.number, invoice: made2.invoice, csrf: order.csrf }),
      });
      const done = (await attached.json()) as { ok?: boolean; error?: string };
      if (!attached.ok || !done.ok) {
        setError(t(`error.${done.error ?? "failed"}`));
        return;
      }

      // Своя страница заказа: на неё покупатель вернётся с оплаты, и на ней видно
      // состояние. Переход на `pay_url` делает уже она — так заказ не теряется, если
      // окно оплаты закрыли.
      router.push(`/order/${order.number}?go=1`);
    } catch {
      setError(t("error.offline"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={compact ? "" : "mt-2"}>
      <button
        type="button"
        onClick={run}
        disabled={busy}
        data-testid="buy-now"
        className={className}
        aria-busy={busy}
      >
        {busy ? t("busy") : t("label")}
      </button>
      {error ? <p className="mt-1 text-[12px] leading-snug text-accent">{error}</p> : null}
    </div>
  );
}

/** Отказ службы её словами: сумма ниже или выше предела, частота, выключенная ссылка. */
function serviceWords(
  t: (key: string, values?: Record<string, string | number>) => string,
  code: string | undefined,
  min: string | undefined,
  max: string | undefined,
): string {
  if (code === "amount-below-min" && min) return t("error.belowMin", { min });
  if (code === "amount-above-max" && max) return t("error.aboveMax", { max });
  if (code === "too-many-requests") return t("error.tooManyService");
  if (code === "unavailable") return t("error.unavailable");
  if (code === "not-found") return t("error.linkMissing");
  return t("error.failed");
}
