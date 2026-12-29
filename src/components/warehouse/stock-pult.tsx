"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { recordMovement, recountStock } from "@/app/actions/warehouses";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import {
  placeActions,
  placeQty,
  pultTotals,
  sellableState,
  type PultAction,
  type PultLot,
  type PultPlace,
  type PultTransit,
} from "@/lib/warehouse/pult";

/**
 * Пульт товара (слайс JP, прототип 29.12): сверху состояния, ниже места с партиями,
 * у каждого места свои кнопки. На компьютере кнопки видны у всех мест сразу, на
 * телефоне — у того места, которое нажали (решение владельца 29.12). Все три действия
 * пишут той же дверью `writeMovement`, что страница склада (правило BI).
 */
export function StockPult({
  companyId,
  productId,
  places,
  transit,
  lotTracking,
  canEdit,
  orderHref,
  warehousesHref,
}: {
  companyId: string;
  productId: string;
  places: PultPlace[];
  transit: PultTransit[];
  lotTracking: boolean;
  canEdit: boolean;
  orderHref: string | null;
  warehousesHref: string;
}) {
  const t = useTranslations("cabinetProducts.pult");
  const tw = useTranslations("warehouses");
  const format = useFormatter();
  const totals = pultTotals(places, transit);
  const shelves = places.filter((p) => p.kind === "SHELF");
  const [selected, setSelected] = useState<string | null>(places[0]?.warehouseId ?? null);
  const [open, setOpen] = useState<{ place: string; action: PultAction } | null>(null);

  const tile = "rounded-lg border border-hairline bg-card p-3";
  const date = (d: Date) => format.dateTime(d, { day: "numeric", month: "short", year: "numeric" });

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <div className={tile}>
          <p className="text-[12px] text-muted">{t("available")}</p>
          <p className="num text-2xl font-semibold">{totals.available}</p>
        </div>
        <div className={tile}>
          <p className="text-[12px] text-muted">{t("onShelf")}</p>
          <p className="num text-2xl font-semibold">{totals.onShelf}</p>
        </div>
        <div className={tile}>
          <p className="text-[12px] text-muted">{t("blocked")}</p>
          <p className={`num text-2xl font-semibold ${totals.blocked > 0 ? "text-danger" : ""}`}>{totals.blocked}</p>
        </div>
        <div className={tile}>
          <p className="text-[12px] text-muted">{t("inTransit")}</p>
          <p className="num text-2xl font-semibold">{totals.inTransit}</p>
        </div>
      </div>

      {transit.length > 0 ? (
        <ul className="text-[13px] space-y-1">
          {transit.map((m) => (
            <li key={m.movementId} className="text-muted">
              <span className="num text-foreground">{m.qty}</span> · {m.toName ?? "—"}
              {m.carrierName ? ` · ${m.carrierName}` : ""}
              {m.expectedAt ? ` · ${t("expected", { date: date(m.expectedAt) })}` : ""}
            </li>
          ))}
        </ul>
      ) : null}

      {places.length === 0 ? (
        <div className="space-y-2">
          <p className="text-[13px] text-muted">{t("noPlaces")}</p>
          <Link href={warehousesHref} className={ADMIN_BUTTON_SECONDARY}>
            {t("toWarehouses")}
          </Link>
        </div>
      ) : (
        <ul className="space-y-3">
          {places.map((place) => {
            const isSelected = selected === place.warehouseId;
            const actions = canEdit ? placeActions(place, { shelfCount: shelves.length }) : [];
            return (
              <li key={place.warehouseId} className="rounded-lg border border-hairline p-3 min-w-0">
                <button
                  type="button"
                  className="w-full text-start flex items-start justify-between gap-3 min-w-0"
                  onClick={() => setSelected(isSelected ? null : place.warehouseId)}
                  aria-expanded={isSelected}
                >
                  <span className="min-w-0">
                    <span className="block font-medium [overflow-wrap:anywhere]">{place.name}</span>
                    <span className="block text-[12px] text-muted">
                      {place.kind === "SHELF" && place.online ? t("onlineShelf") : tw(`kinds.${place.kind}`)}
                      {place.pointName ? ` · ${place.pointName}` : ""}
                    </span>
                  </span>
                  <span className="num text-lg font-semibold shrink-0">{placeQty(place)}</span>
                </button>

                {place.lots.some((l) => l.code || l.expiresAt || !sellableState(l.state)) ? (
                  <ul className="mt-2 space-y-1 text-[13px]">
                    {place.lots.map((lot) => (
                      <LotRow key={lot.lotId ?? "none"} lot={lot} date={date} />
                    ))}
                  </ul>
                ) : null}

                {actions.length > 0 ? (
                  <div className={`${isSelected ? "flex" : "hidden"} md:flex flex-wrap gap-2 mt-3`}>
                    {actions.map((a) => (
                      <button
                        key={a}
                        type="button"
                        className={`${ADMIN_BUTTON_SECONDARY} md:w-auto`}
                        aria-pressed={open?.place === place.warehouseId && open.action === a}
                        onClick={() =>
                          setOpen(open?.place === place.warehouseId && open.action === a ? null : { place: place.warehouseId, action: a })
                        }
                      >
                        {t(`action.${a}`)}
                      </button>
                    ))}
                  </div>
                ) : null}

                {open?.place === place.warehouseId ? (
                  <ActionForm
                    key={open.action}
                    action={open.action}
                    companyId={companyId}
                    productId={productId}
                    place={place}
                    shelves={shelves}
                    lotTracking={lotTracking}
                    onDone={() => setOpen(null)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-col md:flex-row gap-2">
        {orderHref ? (
          <Link href={orderHref} className={`${ADMIN_BUTTON_SECONDARY} md:w-auto`}>
            {t("order")}
          </Link>
        ) : null}
        <Link href={warehousesHref} className={`${ADMIN_BUTTON_SECONDARY} md:w-auto`}>
          {t("toWarehouses")}
        </Link>
      </div>
    </div>
  );
}

function LotRow({ lot, date }: { lot: PultLot; date: (d: Date) => string }) {
  const t = useTranslations("cabinetProducts.pult");
  const tone =
    lot.state === "expired" || lot.state === "recalled" ? "text-danger" : lot.state === "soon" ? "text-amber-500" : "text-muted";
  return (
    <li className="flex justify-between gap-3 min-w-0">
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {lot.code ? <span className="num">{lot.code}</span> : <span className="text-muted">{t("noLot")}</span>}
        <span className={tone}>
          {" · "}
          {lot.state === "recalled"
            ? t("state.recalled")
            : lot.state === "expired"
              ? t("state.expired", { date: date(lot.expiresAt!) })
              : lot.expiresAt
                ? t("state.until", { date: date(lot.expiresAt) })
                : t("state.noExpiry")}
        </span>
      </span>
      <span className="num shrink-0">{lot.qty}</span>
    </li>
  );
}

function ActionForm({
  action,
  companyId,
  productId,
  place,
  shelves,
  lotTracking,
  onDone,
}: {
  action: PultAction;
  companyId: string;
  productId: string;
  place: PultPlace;
  shelves: PultPlace[];
  lotTracking: boolean;
  onDone: () => void;
}) {
  const t = useTranslations("cabinetProducts.pult");
  const tw = useTranslations("warehouses");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [qty, setQty] = useState("");
  const [lotCode, setLotCode] = useState("");
  const [lotExpiresAt, setLotExpiresAt] = useState("");
  const [reason, setReason] = useState("");
  const sellable = place.lots.filter((l) => sellableState(l.state) && l.qty > 0);
  const lots = action === "shelf" ? sellable : place.lots;
  const [lotIndex, setLotIndex] = useState(0);
  const [shelfId, setShelfId] = useState(shelves.find((s) => s.warehouseId !== place.warehouseId)?.warehouseId ?? "");

  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";
  const lot = lots[lotIndex];

  const submit = () =>
    start(async () => {
      setError(null);
      let r: { ok: boolean; reason?: string };
      if (action === "recount") {
        r = await recountStock(companyId, {
          productId,
          warehouseId: place.warehouseId,
          lotId: lot?.lotId ?? null,
          counted: qty,
          reason,
        });
      } else {
        r = await recordMovement(companyId, {
          kind: action === "receive" ? "RECEIPT" : "TRANSFER",
          productId,
          fromWarehouseId: action === "shelf" ? place.warehouseId : null,
          toWarehouseId: action === "shelf" ? shelfId : place.warehouseId,
          qty,
          carrierName: null,
          trackingCode: null,
          expectedAt: null,
          note: null,
          lotId: action === "shelf" ? (lot?.lotId ?? null) : null,
          lotCode: action === "receive" && lotTracking ? lotCode : null,
          lotExpiresAt: action === "receive" && lotTracking ? lotExpiresAt || null : null,
        });
      }
      if (!r.ok) {
        const key = r.reason ?? "failed";
        setError(t.has(`error.${key}`) ? t(`error.${key}`) : tw.has(`error.${key}`) ? tw(`error.${key}`) : tw("error.failed"));
        return;
      }
      onDone();
      router.refresh();
    });

  const lotLabel = (l: PultLot) => `${l.code ?? t("noLot")} · ${l.qty}`;

  return (
    <div className="mt-3 border border-hairline rounded-lg p-3 space-y-3">
      <p className="text-[13px] text-muted">{t(`hint.${action}`)}</p>

      {action === "shelf" ? (
        <label className="block space-y-1">
          <span className={label}>{t("toShelf")}</span>
          <select className={field} value={shelfId} onChange={(e) => setShelfId(e.target.value)}>
            {shelves
              .filter((s) => s.warehouseId !== place.warehouseId)
              .map((s) => (
                <option key={s.warehouseId} value={s.warehouseId}>
                  {s.name}
                </option>
              ))}
          </select>
        </label>
      ) : null}

      {action !== "receive" && lots.length > 1 ? (
        <label className="block space-y-1">
          <span className={label}>{t("lot")}</span>
          <select className={field} value={lotIndex} onChange={(e) => setLotIndex(Number(e.target.value))}>
            {lots.map((l, i) => (
              <option key={l.lotId ?? "none"} value={i}>
                {lotLabel(l)}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {action === "receive" && lotTracking ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block space-y-1 min-w-0">
            <span className={label}>{t("lotCode")}</span>
            <input className={field} value={lotCode} onChange={(e) => setLotCode(e.target.value)} />
          </label>
          <label className="block space-y-1 min-w-0">
            <span className={label}>{t("lotExpiresAt")}</span>
            <input type="date" className={field} value={lotExpiresAt} onChange={(e) => setLotExpiresAt(e.target.value)} />
          </label>
        </div>
      ) : null}

      <label className="block space-y-1">
        <span className={label}>{action === "recount" ? t("counted", { qty: lot?.qty ?? 0 }) : t("qty")}</span>
        <input className={field} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
      </label>

      {action === "recount" ? (
        <label className="block space-y-1">
          <span className={label}>{t("reason")}</span>
          <input className={field} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      ) : null}

      <button
        type="button"
        className={ADMIN_BUTTON}
        disabled={pending || !qty.trim() || (action === "shelf" && !shelfId)}
        onClick={submit}
      >
        {t(`submit.${action}`)}
      </button>
      {error ? <p className="text-[13px] text-danger">{error}</p> : null}
    </div>
  );
}
