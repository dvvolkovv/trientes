"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { recordMovement } from "@/app/actions/warehouses";
import { ADMIN_BUTTON } from "@/lib/admin-ui";

export type ShelfOutSource = {
  warehouseId: string;
  name: string;
  lotId: string | null;
  lotCode: string | null;
  qty: number;
};

/**
 * «Выложить на полку» (слайс IP, ТЗ «Путь продавца», шаг 7). Это обычное перемещение
 * склад → полка и пишет его та же дверь, что форма движения на странице склада
 * (`recordMovement` → `writeMovement`): у остатка один автор (правило BI). Перевозчика тут
 * нет — значит товар на полке сразу; дальняя доставка со статусом «в пути» остаётся на
 * странице склада, где есть поля перевозчика.
 */
export function ShelfOutForm({
  companyId,
  productId,
  sources,
  shelves,
}: {
  companyId: string;
  productId: string;
  sources: ShelfOutSource[];
  shelves: { id: string; name: string }[];
}) {
  const t = useTranslations("cabinetProducts");
  const tw = useTranslations("warehouses");
  const router = useRouter();
  const [source, setSource] = useState(0);
  const [shelfId, setShelfId] = useState(shelves[0]?.id ?? "");
  const [qty, setQty] = useState(String(sources[0]?.qty ?? ""));
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";
  const from = sources[source];

  return (
    <div className="mt-3 border border-hairline rounded-lg p-3 space-y-3">
      <h4 className="text-sm font-medium">{t("shelfOut.heading")}</h4>
      <label className="block space-y-1">
        <span className={label}>{t("shelfOut.from")}</span>
        <select
          className={field}
          value={source}
          onChange={(e) => {
            const i = Number(e.target.value);
            setSource(i);
            setQty(String(sources[i]?.qty ?? ""));
          }}
        >
          {sources.map((s, i) => (
            <option key={`${s.warehouseId}:${s.lotId ?? ""}`} value={i}>
              {s.lotCode ? t("shelfOut.sourceLot", { name: s.name, lot: s.lotCode, qty: s.qty }) : t("shelfOut.source", { name: s.name, qty: s.qty })}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1">
        <span className={label}>{t("shelfOut.to")}</span>
        <select className={field} value={shelfId} onChange={(e) => setShelfId(e.target.value)}>
          {shelves.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1">
        <span className={label}>{t("shelfOut.qty")}</span>
        <input className={field} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
      </label>
      <button
        type="button"
        disabled={pending || !from || !shelfId}
        className={ADMIN_BUTTON}
        onClick={() =>
          start(async () => {
            setError(null);
            setDone(null);
            const r = await recordMovement(companyId, {
              kind: "TRANSFER",
              productId,
              fromWarehouseId: from.warehouseId,
              toWarehouseId: shelfId,
              qty,
              carrierName: null,
              trackingCode: null,
              expectedAt: null,
              note: null,
              lotId: from.lotId,
            });
            if (!r.ok) {
              setError(tw.has(`error.${r.reason}`) ? tw(`error.${r.reason}`) : tw("error.failed"));
              return;
            }
            setDone(t("shelfOut.done"));
            router.refresh();
          })
        }
      >
        {t("shelfOut.button")}
      </button>
      {done ? <p className="text-[13px] text-emerald-500">{done}</p> : null}
      {error ? <p className="text-[13px] text-danger">{error}</p> : null}
    </div>
  );
}
