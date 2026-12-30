"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { recordMovement, recountStock } from "@/app/actions/warehouses";
import { WRITE_OFF_REASONS } from "@/lib/warehouse/write-off";
import { FilePicker } from "@/components/common/file-picker";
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
  suppliers,
  quarantine,
  writeOffsHref,
}: {
  companyId: string;
  productId: string;
  places: PultPlace[];
  transit: PultTransit[];
  lotTracking: boolean;
  canEdit: boolean;
  orderHref: string | null;
  warehousesHref: string;
  suppliers: { id: string; name: string }[];
  /** Акты этого товара, ждущие утверждения: товар в карантине (слайс JQ). */
  quarantine: { id: string; number: number; qty: number; warehouseName: string | null; href: string }[];
  writeOffsHref: string;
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
          <p className={`num text-2xl font-semibold ${totals.blocked > 0 ? "text-down" : ""}`}>{totals.blocked}</p>
        </div>
        <div className={tile}>
          <p className="text-[12px] text-muted">{t("inTransit")}</p>
          <p className="num text-2xl font-semibold">{totals.inTransit}</p>
        </div>
      </div>

      {quarantine.length > 0 ? (
        <div className="rounded-lg border border-amber-500/40 p-3 space-y-1">
          <p className="text-[13px] font-semibold">
            {t("quarantine.title", { qty: quarantine.reduce((sum, q) => sum + q.qty, 0) })}
          </p>
          <ul className="text-[13px] space-y-1">
            {quarantine.map((q) => (
              <li key={q.id}>
                <Link href={q.href} className="underline underline-offset-2">
                  {t("quarantine.row", { number: q.number, qty: q.qty, place: q.warehouseName ?? "—" })}
                </Link>
              </li>
            ))}
          </ul>
          <p className="text-[12px] text-muted">{t("quarantine.hint")}</p>
        </div>
      ) : null}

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
                    suppliers={suppliers}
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
        <Link href={writeOffsHref} className={`${ADMIN_BUTTON_SECONDARY} md:w-auto`}>
          {t("writeOffs")}
        </Link>
      </div>
    </div>
  );
}

function LotRow({ lot, date }: { lot: PultLot; date: (d: Date) => string }) {
  const t = useTranslations("cabinetProducts.pult");
  const tone =
    lot.state === "expired" || lot.state === "recalled" ? "text-down" : lot.state === "soon" ? "text-amber-500" : "text-muted";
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
  suppliers,
  onDone,
}: {
  action: PultAction;
  companyId: string;
  productId: string;
  place: PultPlace;
  shelves: PultPlace[];
  lotTracking: boolean;
  suppliers: { id: string; name: string }[];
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
  const isWriteOff = action === "writeoff" || action === "return";
  const [writeReason, setWriteReason] = useState<string>(action === "return" ? "return_supplier" : "");
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? "");
  const [notice, setNotice] = useState<string | null>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const sellable = place.lots.filter((l) => sellableState(l.state) && l.qty > 0);
  const lots =
    action === "shelf" ? sellable : isWriteOff ? place.lots.filter((l) => l.qty > 0) : place.lots;
  const [lotIndex, setLotIndex] = useState(0);
  const [shelfId, setShelfId] = useState(shelves.find((s) => s.warehouseId !== place.warehouseId)?.warehouseId ?? "");

  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";
  const lot = lots[lotIndex];

  const submit = () =>
    start(async () => {
      setError(null);
      let r: { ok: boolean; reason?: string; pending?: boolean; number?: number; writeOff?: { number: number; pending: boolean } };
      if (isWriteOff) {
        // Одна дверь на акт и его фото (`POST /api/write-off`, починка JY).
        const body = new FormData();
        body.set("companyId", companyId);
        body.set("productId", productId);
        body.set("warehouseId", place.warehouseId);
        body.set("lotId", lot?.lotId ?? "");
        body.set("reason", writeReason);
        body.set("note", reason);
        body.set("qty", qty);
        body.set("supplierId", writeReason === "return_supplier" ? supplierId : "");
        for (const f of photos) body.append("photo", f);
        r = await fetch("/api/write-off", { method: "POST", body })
          .then((res) => res.json())
          .catch(() => ({ ok: false, reason: "failed" }));
      } else if (action === "recount") {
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
      const act = isWriteOff && r.number !== undefined ? { number: r.number, pending: Boolean(r.pending) } : r.writeOff;
      if (act) {
        setNotice(
          t(act.pending ? "writeOffDone.pending" : action === "return" ? "returnDone" : "writeOffDone.done", { number: act.number }),
        );
        router.refresh();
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

      {action === "writeoff" ? (
        <div className="space-y-1">
          <span className={label}>{t("writeReason")}</span>
          <div className="flex flex-wrap gap-2">
            {WRITE_OFF_REASONS.filter((k) => k !== "return_supplier").map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={writeReason === k}
                className={`min-h-11 rounded-full border px-3 text-[13px] ${
                  writeReason === k ? "border-accent text-foreground bg-accent/10" : "border-hairline text-muted"
                }`}
                onClick={() => setWriteReason(k)}
              >
                {tw(`writeOff.reason.${k}`)}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {action === "return" && suppliers.length === 0 ? (
        <p className="text-[13px] text-muted">{t("noSuppliers")}</p>
      ) : null}

      {action === "return" && suppliers.length > 0 ? (
        <label className="block space-y-1">
          <span className={label}>{t("supplier")}</span>
          <select className={field} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {action === "recount" || isWriteOff ? (
        <label className="block space-y-1">
          <span className={label}>
            {isWriteOff
              ? t(writeReason === "other" || writeReason === "shortage" ? "noteRequired" : "noteOptional")
              : t("reason")}
          </span>
          <input className={field} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      ) : null}

      {isWriteOff ? (
        <div className="space-y-2">
          <span className={label}>{t("photos.label")}</span>
          {photos.length > 0 ? (
            <ul className="flex flex-wrap gap-2 text-[12px]">
              {photos.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-full border border-hairline ps-3 pe-1 min-w-0">
                  <span className="truncate max-w-[10rem]">{f.name}</span>
                  <button
                    type="button"
                    className="min-h-9 px-2 text-muted"
                    aria-label={t("photos.remove")}
                    onClick={() => setPhotos(photos.filter((_, j) => j !== i))}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {photos.length < 4 ? (
            <FilePicker
              label={t("photos.add")}
              accept="image/png,image/jpeg,image/webp"
              multiple
              onFiles={(list) => setPhotos([...photos, ...Array.from(list)].slice(0, 4))}
              className="md:w-auto"
            />
          ) : null}
          <p className="text-[12px] text-muted">{t("photos.hint")}</p>
        </div>
      ) : null}

      <button
        type="button"
        className={ADMIN_BUTTON}
        disabled={pending || !qty.trim() || (action === "shelf" && !shelfId) || (action === "writeoff" && !writeReason) || (action === "return" && suppliers.length === 0) || Boolean(notice)}
        onClick={submit}
      >
        {t(`submit.${action}`)}
      </button>
      {action === "writeoff" && !writeReason ? <p className="text-[12px] text-muted">{t("pickReason")}</p> : null}
      {error ? <p className="text-[13px] text-down">{error}</p> : null}
      {notice ? <p className="text-[13px] text-up">{notice}</p> : null}
    </div>
  );
}
