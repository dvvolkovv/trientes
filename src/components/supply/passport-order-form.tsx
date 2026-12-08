"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { orderFromPassport } from "@/app/actions/supply-passport";
import { effectiveOption } from "@/lib/supply/select";

/**
 * Заявка производителю паспорта (ТЗ WPP 15.5 п. 4, слайс EW). Строку поставщика заводит
 * сервер по названию производителя: заставлять товароведа набирать идентификатор чужого
 * предприятия руками значило бы, что паспорт каналом не является.
 *
 * Второго черновика тому же производителю не плодим («одна заявка — один получатель»):
 * если строка этой позиции уже в черновике — ведём туда и говорим это словами.
 */
export function PassportOrderForm({
  companyId,
  productId,
  locale,
  warehouses,
}: {
  companyId: string;
  productId: string;
  locale: string;
  warehouses: { id: string; name: string }[];
}) {
  const t = useTranslations("cabinetProductSupply");
  const router = useRouter();
  const [qty, setQty] = useState("");
  const [warehouseRaw, setWarehouse] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";
  // Список мог прийти позже формы (`effectiveOption`, дефект живого прогона BI).
  const options = [{ id: "", name: t("warehouseNone") }, ...warehouses];
  const warehouseId = effectiveOption(options.map((o) => o.id), warehouseRaw);

  return (
    <div className="space-y-3">
      <div className="grid md:grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className={label}>{t("qty")}</span>
          <input value={qty} onChange={(e) => setQty(e.target.value)} className={`${field} num`} />
        </label>
        <label className="block space-y-1">
          <span className={label}>{t("warehouse")}</span>
          <select value={warehouseId} onChange={(e) => setWarehouse(e.target.value)} className={field}>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <button
        type="button"
        disabled={pending || qty.trim().length === 0}
        onClick={() => {
          setError(null);
          start(async () => {
            const res = await orderFromPassport(companyId, productId, {
              qty,
              warehouseId: warehouseId || null,
            });
            if (res.ok) {
              router.push(`/${locale}/cabinet/companies/${companyId}/supply/${res.id}`);
            } else {
              setError(res.reason);
            }
          });
        }}
        className="h-12 px-4 rounded-md bg-accent text-accent-foreground text-sm font-medium disabled:opacity-50"
      >
        {t("orderSubmit")}
      </button>
      <p className="text-[11px] text-muted">{t("orderHint")}</p>
      {error ? <p className="text-[13px] text-red-500">{t(`error.${error}`)}</p> : null}
    </div>
  );
}
