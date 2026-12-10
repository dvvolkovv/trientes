"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { deleteReorderRule, saveReorderRule } from "@/app/actions/supply";
import { PRODUCER_TARGET, effectiveOption } from "@/lib/supply/select";
import { belowThreshold } from "@/lib/supply/reorder";

export type RuleRow = {
  id: string;
  warehouseName: string;
  productName: string;
  supplierName: string | null;
  /** Адресат — производитель паспорта: его называет сам паспорт (слайс EW). */
  toProducer: boolean;
  minQty: number;
  targetQty: number;
  onHand: number;
  /** Срок поставки и кратность упаковки (слайс EV) — необязательные. */
  leadTimeDays: number | null;
  packSize: number | null;
};

export type RuleOption = { id: string; name: string };

/**
 * Правила автозаказа. Прогон по ним **формирует черновик** и уведомляет тех, кто вправе
 * заказывать: отправка — обещание купить, и её делает человек. Адресат у правила
 * обязателен — заявку иначе некому адресовать, — но он двух видов: названный поставщик
 * или производитель паспорта, которого называет сам паспорт (слайс EW).
 */
export function ReorderRules({
  companyId,
  rows,
  warehouses,
  products,
  suppliers,
  editable,
}: {
  companyId: string;
  rows: RuleRow[];
  warehouses: RuleOption[];
  products: RuleOption[];
  suppliers: RuleOption[];
  editable: boolean;
}) {
  const t = useTranslations("supply");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [warehouseRaw, setWarehouseId] = useState(warehouses[0]?.id ?? "");
  const [productRaw, setProductId] = useState(products[0]?.id ?? "");
  const [supplierRaw, setSupplierId] = useState(PRODUCER_TARGET);
  const [minQty, setMinQty] = useState("");
  const [targetQty, setTargetQty] = useState("");
  const [leadTimeDays, setLeadTimeDays] = useState("");
  const [packSize, setPackSize] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";
  // Списки могли прийти позже формы — см. `effectiveOption`.
  const warehouseId = effectiveOption(warehouses.map((w) => w.id), warehouseRaw);
  const productId = effectiveOption(products.map((p) => p.id), productRaw);
  // Адресат «производитель паспорта» стоит в том же списке первой строкой: заявку
  // адресует либо названный поставщик, либо сам паспорт (слайс EW).
  const supplierOptions = [{ id: PRODUCER_TARGET, name: t("ruleToProducer") }, ...suppliers];
  const supplierId = effectiveOption(supplierOptions.map((s) => s.id), supplierRaw);

  return (
    <section className="mb-10">
      <h2 className="text-xs uppercase tracking-[0.2em] text-muted mb-3">{t("rulesHeading")}</h2>
      <p className="text-sm text-muted mb-3">{t("rulesIntro")}</p>
      {/* Поправки считаются по нашим же данным; сезонности у нас нет, и мы говорим это. */}
      <p className="text-[11px] text-muted mb-3">{t("seasonalityNote")}</p>

      {rows.length === 0 ? (
        <p className="text-sm text-muted mb-3">{t("rulesEmpty")}</p>
      ) : (
        <ul className="flex flex-col gap-2 mb-3">
          {rows.map((r) => (
            <li key={r.id} className="border border-hairline rounded-lg p-3">
              <div className="text-sm font-medium">
                {r.productName}{" "}
                {/* Порог достигнут — то же сравнение, которым сводка CM считает число
                    «ниже порога»: иначе число на плитке нечем разобрать глазом здесь. */}
                {belowThreshold(r) ? (
                  <span className="ms-2 rounded-full bg-accent px-2 py-0.5 text-[10.5px] font-bold text-accent-foreground">
                    {t("ruleBelow")}
                  </span>
                ) : null}
              </div>
              <div className="text-[11px] text-muted num">
                {r.warehouseName} · {t("ruleThreshold", { min: r.minQty, target: r.targetQty })} ·{" "}
                {t("ruleOnHand", { qty: r.onHand })}
                {r.leadTimeDays ? ` · ${t("ruleLead", { days: r.leadTimeDays })}` : ""}
                {r.packSize ? ` · ${t("rulePack", { qty: r.packSize })}` : ""} ·{" "}
                {r.toProducer ? t("ruleToProducer") : r.supplierName}
              </div>
              {editable ? (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    setError(null);
                    start(async () => {
                      const res = await deleteReorderRule(companyId, r.id);
                      if (res.ok) router.refresh();
                      else setError(res.reason);
                    });
                  }}
                  className="h-12 px-4 rounded-md border border-hairline text-sm mt-3 disabled:opacity-50"
                >
                  {t("deleteRule")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {editable ? (
        warehouses.length === 0 || products.length === 0 ? (
          <p className="text-sm text-muted">{t("rulesNeedParts")}</p>
        ) : open ? (
          <div className="border border-hairline rounded-lg p-4 space-y-3">
            <div className="grid md:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className={label}>{t("warehouse")}</span>
                <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className={field}>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className={label}>{t("product")}</span>
                <select value={productId} onChange={(e) => setProductId(e.target.value)} className={field}>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className={label}>{t("minQty")}</span>
                <input value={minQty} onChange={(e) => setMinQty(e.target.value)} className={`${field} num`} />
              </label>
              <label className="block space-y-1">
                <span className={label}>{t("targetQty")}</span>
                <input value={targetQty} onChange={(e) => setTargetQty(e.target.value)} className={`${field} num`} />
              </label>
              <label className="block space-y-1">
                <span className={label}>{t("leadTimeDays")}</span>
                <input value={leadTimeDays} onChange={(e) => setLeadTimeDays(e.target.value)} className={`${field} num`} />
              </label>
              <label className="block space-y-1">
                <span className={label}>{t("packSize")}</span>
                <input value={packSize} onChange={(e) => setPackSize(e.target.value)} className={`${field} num`} />
              </label>
              <label className="block space-y-1">
                <span className={label}>{t("supplier")}</span>
                <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className={field}>
                  {supplierOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setError(null);
                  start(async () => {
                    const res = await saveReorderRule(companyId, {
                      warehouseId,
                      productId,
                      supplierId,
                      minQty,
                      targetQty,
                      leadTimeDays,
                      packSize,
                    });
                    if (res.ok) {
                      setMinQty("");
                      setTargetQty("");
                      setLeadTimeDays("");
                      setPackSize("");
                      setOpen(false);
                      router.refresh();
                    } else {
                      setError(res.reason);
                    }
                  });
                }}
                className="h-12 px-4 rounded-md bg-accent text-accent-foreground text-sm font-medium disabled:opacity-50"
              >
                {t("save")}
              </button>
              <button type="button" onClick={() => setOpen(false)} className="h-12 px-4 rounded-md border border-hairline text-sm">
                {t("cancel")}
              </button>
            </div>
            {error ? <p className="text-[13px] text-red-500">{t(`error.${error}`)}</p> : null}
          </div>
        ) : (
          <button type="button" onClick={() => setOpen(true)} className="h-12 px-4 rounded-md border border-hairline text-sm">
            {t("addRule")}
          </button>
        )
      ) : null}
      {!open && error ? <p className="text-[13px] text-red-500 mt-2">{t(`error.${error}`)}</p> : null}
    </section>
  );
}
