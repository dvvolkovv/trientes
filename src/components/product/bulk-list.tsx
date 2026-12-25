"use client";

import { Children, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { bulkReceive, bulkShelfOut, bulkUpdateOffers } from "@/app/actions/products-bulk";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_PILL, adminChoiceLook } from "@/lib/admin-ui";
import { BULK_MAX } from "@/lib/products/bulk-rules";

type Action = "price" | "cashback" | "receive" | "shelf";

/**
 * Список товаров с выбором строк (слайс IS). Строки рисует **сервер** и передаёт детьми —
 * клиентская копия карточки строки разошлась бы с серверной (приём `QueueSpamList`, AT).
 * Действия — только те, на которые у человека есть право (правило BI): цена и кэшбэк —
 * `pricing`, приход и полка — склады всего предприятия.
 */
export function BulkProductList({
  companyId,
  items,
  canPricing,
  canStock,
  warehouses,
  shelves,
  children,
}: {
  companyId: string;
  items: { id: string; name: string }[];
  canPricing: boolean;
  canStock: boolean;
  warehouses: { id: string; name: string }[];
  shelves: { id: string; name: string }[];
  children: ReactNode;
}) {
  const t = useTranslations("cabinetProducts.bulk");
  const to = useTranslations("offers");
  const tw = useTranslations("warehouses");
  const router = useRouter();
  const rows = Children.toArray(children);
  const [picking, setPicking] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [action, setAction] = useState<Action | null>(null);
  const [priceMode, setPriceMode] = useState<"set" | "percent">("percent");
  const [value, setValue] = useState("");
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id ?? "");
  const [shelfId, setShelfId] = useState(shelves[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ done: number; skipped: { productId: string; reason: string }[] } | null>(null);
  const [pending, start] = useTransition();

  const actions: Action[] = [
    ...(canPricing ? (["price", "cashback"] as const) : []),
    ...(canStock && warehouses.length > 0 ? (["receive"] as const) : []),
    ...(canStock && shelves.length > 0 ? (["shelf"] as const) : []),
  ];
  // Строки приходят блоками, а не `<li>`: обёртку ставит этот компонент, иначе в режиме
  // выбора `<li>` оказался бы внутри `<li>`.
  const plain = (
    <ul className="flex flex-col gap-2">
      {rows.map((row, i) => (
        <li key={items[i]?.id ?? i}>{row}</li>
      ))}
    </ul>
  );
  if (actions.length === 0 || items.length < 2) return plain;

  const nameOf = (id: string) => items.find((i) => i.id === id)?.name ?? id;
  const reasonText = (r: string) =>
    t.has(`reason.${r}`) ? t(`reason.${r}`) : to.has(`error.${r}`) ? to(`error.${r}`) : tw.has(`error.${r}`) ? tw(`error.${r}`) : t("reason.failed");
  const toggle = (id: string) => setChosen((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const allChosen = chosen.length === Math.min(items.length, BULK_MAX);
  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";

  const blocker =
    chosen.length === 0
      ? t("needRows")
      : !action
        ? t("needAction")
        : (action === "price" || action === "receive") && !value.trim()
          ? t("needValue")
          : null;

  function submit() {
    if (!action) return;
    setError(null);
    setResult(null);
    start(async () => {
      const r =
        action === "price"
          ? await bulkUpdateOffers(companyId, chosen, { kind: "price", change: { mode: priceMode, value } })
          : action === "cashback"
            ? await bulkUpdateOffers(companyId, chosen, { kind: "cashback", value })
            : action === "receive"
              ? await bulkReceive(companyId, chosen, { warehouseId, qty: value })
              : await bulkShelfOut(companyId, chosen, shelfId);
      if (!r.ok) {
        setError(reasonText(r.reason));
        return;
      }
      setResult({ done: r.done, skipped: r.skipped });
      router.refresh();
    });
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <button
          type="button"
          className={`${ADMIN_PILL} ${adminChoiceLook(null, picking).className}`}
          onClick={() => {
            setPicking((p) => !p);
            setChosen([]);
            setResult(null);
            setError(null);
          }}
        >
          {picking ? t("stop") : t("start")}
        </button>
        {picking ? (
          <>
            <button
              type="button"
              className={`${ADMIN_PILL} ${adminChoiceLook(null, false).className}`}
              onClick={() => setChosen(allChosen ? [] : items.slice(0, BULK_MAX).map((i) => i.id))}
            >
              {allChosen ? t("none") : t("all")}
            </button>
            <span className="text-[13px] text-muted">{t("chosen", { count: chosen.length })}</span>
          </>
        ) : null}
      </div>

      {picking ? (
        <div className="border border-hairline rounded-lg p-3 mb-4 space-y-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("actionsLabel")}>
            {actions.map((a) => (
              <button
                key={a}
                type="button"
                className={`${ADMIN_PILL} ${adminChoiceLook(null, action === a).className}`}
                onClick={() => {
                  setAction(a);
                  setValue("");
                  setResult(null);
                  setError(null);
                }}
              >
                {t(`action.${a}`)}
              </button>
            ))}
          </div>

          {action === "price" ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                {(["percent", "set"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`${ADMIN_PILL} ${adminChoiceLook(null, priceMode === m).className}`}
                    onClick={() => setPriceMode(m)}
                  >
                    {t(`priceMode.${m}`)}
                  </button>
                ))}
              </div>
              <label className="block space-y-1">
                <span className={label}>{priceMode === "percent" ? t("percentLabel") : t("priceLabel")}</span>
                <input className={field} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
              </label>
              <p className="text-[12px] text-muted">{priceMode === "percent" ? t("percentHint") : t("priceHint")}</p>
            </div>
          ) : null}

          {action === "cashback" ? (
            <div className="space-y-2">
              <label className="block space-y-1">
                <span className={label}>{t("cashbackLabel")}</span>
                <input className={field} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
              </label>
              <p className="text-[12px] text-muted">{t("cashbackHint")}</p>
            </div>
          ) : null}

          {action === "receive" ? (
            <div className="space-y-2">
              <label className="block space-y-1">
                <span className={label}>{t("warehouseLabel")}</span>
                <select className={field} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className={label}>{t("qtyLabel")}</span>
                <input className={field} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
              </label>
              <p className="text-[12px] text-muted">{t("receiveHint")}</p>
            </div>
          ) : null}

          {action === "shelf" ? (
            <div className="space-y-2">
              <label className="block space-y-1">
                <span className={label}>{t("shelfLabel")}</span>
                <select className={field} value={shelfId} onChange={(e) => setShelfId(e.target.value)}>
                  {shelves.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-[12px] text-muted">{t("shelfHint")}</p>
            </div>
          ) : null}

          <button
            type="button"
            className={blocker ? ADMIN_BUTTON_SECONDARY : ADMIN_BUTTON}
            disabled={pending || blocker !== null}
            onClick={submit}
          >
            {pending ? t("working") : t("apply", { count: chosen.length })}
          </button>
          {blocker ? <p className="text-[12px] text-muted">{blocker}</p> : null}
          {error ? <p className="text-[13px] text-danger">{error}</p> : null}
          {result ? (
            <div className="text-[13px] space-y-1">
              <p className={result.done > 0 ? "text-emerald-500" : "text-muted"}>
                {t("result", { done: result.done, skipped: result.skipped.length })}
              </p>
              {result.skipped.length > 0 ? (
                <ul className="space-y-0.5">
                  {result.skipped.map((s) => (
                    <li key={s.productId} className="text-muted break-words">
                      {t("skippedRow", { name: nameOf(s.productId), reason: reasonText(s.reason) })}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      <ul className="flex flex-col gap-2">
        {rows.map((row, i) => {
          const id = items[i]?.id;
          if (!picking || !id) return <li key={id ?? i}>{row}</li>;
          const on = chosen.includes(id);
          return (
            <li key={id} className="flex items-center gap-2">
              <input
                type="checkbox"
                aria-label={t("pick", { name: items[i].name })}
                className="h-6 w-6 shrink-0 accent-[var(--color-accent)]"
                checked={on}
                onChange={() => toggle(id)}
              />
              <div className="min-w-0 flex-1">{row}</div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
