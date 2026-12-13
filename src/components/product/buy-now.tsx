"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { runPayFlow } from "@/components/product/pay-flow";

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
    // Путь оплаты один на «Купить» и на оплату записи занятия (слайс FZ): шаги живут в
    // `runPayFlow`, здесь только кнопка и слова отказа.
    const res = await runPayFlow({ productId, companyId });
    setBusy(false);
    if (!res.ok) {
      setError(t(res.key, res.values));
      return;
    }
    // Своя страница заказа: на неё покупатель вернётся с оплаты, и на ней видно
    // состояние. Переход на `pay_url` делает уже она — так заказ не теряется, если окно
    // оплаты закрыли.
    router.push(`/order/${res.number}?go=1`);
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
