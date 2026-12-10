"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  acceptPrice,
  closePrice,
  deleteWholesaleRow,
  movePriceRequest,
  saveRrp,
  saveWholesaleRow,
} from "@/app/actions/wholesale";
import { WHOLESALE_SCOPES } from "@/lib/products/wholesale";
import { OFFER_CURRENCIES, OFFER_UNITS } from "@/lib/products/offers-rules";
import { ADMIN_BUTTON, ADMIN_BUTTON_DANGER, ADMIN_BUTTON_SECONDARY, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";
import { PriceRequestCard, type RequestCard } from "@/components/product/price-request-card";
import { intlLocale } from "@/lib/locales";

export type PriceRowCard = {
  id: string;
  scope: "ALL" | "DEALERS" | "COMPANY";
  buyerName: string | null;
  country: string | null;
  minQty: number;
  price: number | null;
  currency: string | null;
  discountPercent: number | null;
  unit: string;
  validFrom: string | null;
  validTo: string | null;
  note: string | null;
  fromRequest: boolean;
};

export type BuyerOption = { id: string; name: string };

const field = "w-full rounded-lg border border-line bg-card px-3 py-2 text-base";
const label = "block text-[12.5px] text-muted mb-1";

/**
 * Оптовый прайс глазами производителя (слайс EQ, ТЗ WPP 18).
 *
 * Уровни ТЗ — одна таблица строк: область, страна, порог объёма, срок. Побеждает самая
 * конкретная, и порядок назван на экране словами, а не оставлен на догадку: «применяется
 * самая конкретная строка» — весь смысл раздела.
 */
export function WholesaleManager({
  companyId,
  productId,
  rows,
  requests,
  buyers,
  rrp,
}: {
  companyId: string;
  productId: string;
  rows: PriceRowCard[];
  requests: RequestCard[];
  buyers: BuyerOption[];
  rrp: { price: number; currency: string } | null;
}) {
  const t = useTranslations("cabinetProducts.wholesale");
  // Единицы — тот же словарь, что у предложения и у «где взять»: своей копии не заводим
  // (болезнь списка локалей из уборки AU).
  const tu = useTranslations("offers.units");
  const locale = useLocale();
  const router = useRouter();
  const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(intlLocale(locale)) : "—");
  // Имя страны — на языке страницы: английское «Switzerland» рядом с русским текстом это
  // одна вещь двумя словами (болезнь BQ, поймана живым прогоном EI).
  const regions = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: "region" });
    } catch {
      return null;
    }
  }, [locale]);
  const land = (code: string | null) => (code ? regions?.of(code) ?? code : null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const [scope, setScope] = useState<"ALL" | "DEALERS" | "COMPANY">("ALL");
  const [buyer, setBuyer] = useState("");
  const [country, setCountry] = useState("");
  const [minQty, setMinQty] = useState("");
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState("EUR");
  const [discount, setDiscount] = useState("");
  const [unit, setUnit] = useState("pcs");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");

  const [rrpPrice, setRrpPrice] = useState(rrp ? String(rrp.price) : "");
  const [rrpCurrency, setRrpCurrency] = useState(rrp?.currency ?? "EUR");

  const [removeFor, setRemoveFor] = useState<string | null>(null);

  function run(fn: () => Promise<{ ok: boolean; reason?: string } | undefined>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      const r = await fn();
      if (r?.ok) {
        after?.();
        router.refresh();
      } else setError(r?.reason ?? "forbidden");
    });
  }

  function openForm(row: PriceRowCard | null) {
    setError(null);
    if (!row) {
      setEditing(null);
      setAdding(true);
      setScope("ALL");
      setBuyer("");
      setCountry("");
      setMinQty("");
      setPrice("");
      setCurrency("EUR");
      setDiscount("");
      setUnit("pcs");
      setFrom("");
      setTo("");
      setNote("");
      return;
    }
    setAdding(false);
    setEditing(row.id);
    setScope(row.scope);
    setBuyer(buyers.find((b) => b.name === row.buyerName)?.id ?? "");
    setCountry(row.country ?? "");
    setMinQty(row.minQty ? String(row.minQty) : "");
    setPrice(row.price === null ? "" : String(row.price));
    setCurrency(row.currency ?? "EUR");
    setDiscount(row.discountPercent === null ? "" : String(row.discountPercent));
    setUnit(row.unit);
    setFrom(row.validFrom ?? "");
    setTo(row.validTo ?? "");
    setNote(row.note ?? "");
  }

  function submit() {
    run(
      () =>
        saveWholesaleRow(companyId, productId, editing, {
          scope,
          buyerCompanyId: scope === "COMPANY" ? buyer || null : null,
          country: country || null,
          minQty,
          price,
          currency,
          discountPercent: discount,
          unit,
          validFrom: from || null,
          validTo: to || null,
          note: note || null,
        }),
      () => {
        setAdding(false);
        setEditing(null);
      },
    );
  }

  const open = requests.filter((r) => r.status === "OPEN");
  const closed = requests.filter((r) => r.status !== "OPEN");

  return (
    <div className="space-y-5">
      <p className="text-[12.5px] text-muted leading-relaxed">{t("intro")}</p>

      <div className="space-y-2">
        {rows.length === 0 ? <p className="text-[13px] text-muted">{t("empty")}</p> : null}
        {rows.map((row) => (
          <div key={row.id} className="rounded-xl border border-line p-3 space-y-1">
            <div className="text-[13px] font-semibold break-words">
              {row.price !== null
                ? t("rowPrice", { price: row.price, currency: row.currency ?? "", unit: tu(row.unit) })
                : t("rowDiscount", { percent: row.discountPercent ?? 0 })}
            </div>
            <div className="text-[12.5px] text-muted leading-tight break-words">
              {[
                t(`scope.${row.scope}.label`),
                row.scope === "COMPANY" && row.buyerName ? row.buyerName : null,
                land(row.country),
                row.minQty > 0 ? t("fromQty", { qty: row.minQty }) : null,
                row.validFrom && row.validTo
                  ? t("period", { from: fmt(row.validFrom), to: fmt(row.validTo) })
                  : row.validTo
                    ? t("periodTo", { to: fmt(row.validTo) })
                    : row.validFrom
                      ? t("periodFrom", { from: fmt(row.validFrom) })
                      : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
            {row.note ? <div className="text-[12.5px] text-muted break-words">{row.note}</div> : null}
            {row.fromRequest ? <div className="text-[12.5px] text-muted">{t("fromRequest")}</div> : null}
            <div className="grid grid-cols-2 gap-2 pt-1">
              {row.fromRequest ? (
                <span className="text-[12.5px] text-muted self-center">{t("negotiatedLocked")}</span>
              ) : (
                <button type="button" disabled={pending} onClick={() => openForm(row)} className={ADMIN_BUTTON_SECONDARY}>
                  {t("edit")}
                </button>
              )}
              {removeFor === row.id ? (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => run(() => deleteWholesaleRow(companyId, productId, row.id), () => setRemoveFor(null))}
                  className={ADMIN_BUTTON_DANGER}
                >
                  {t("removeConfirm")}
                </button>
              ) : (
                <button type="button" disabled={pending} onClick={() => setRemoveFor(row.id)} className={ADMIN_BUTTON_SECONDARY}>
                  {t("remove")}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {adding || editing ? (
        <div className="rounded-xl border border-line p-3 space-y-3">
          <div className="grid gap-2">
            {WHOLESALE_SCOPES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScope(s)}
                className={`${ADMIN_TILE_CHOICE} ${scope === s ? "border-accent" : ""}`}
              >
                <span className="font-semibold">{t(`scope.${s}.label`)}</span>
                <span className="block text-[12.5px] text-muted leading-tight">{t(`scope.${s}.hint`)}</span>
              </button>
            ))}
          </div>

          {scope === "COMPANY" ? (
            <label className="block">
              <span className={label}>{t("buyer")}</span>
              <select value={buyer} onChange={(e) => setBuyer(e.target.value)} className={field}>
                <option value="">{t("buyerPick")}</option>
                {buyers.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              {buyers.length === 0 ? <span className="block text-[12.5px] text-muted mt-1">{t("buyerNone")}</span> : null}
            </label>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className={label}>{t("price")}</span>
              <input value={price} onChange={(e) => setPrice(e.target.value)} className={`${field} num`} inputMode="decimal" />
            </label>
            <label className="block">
              <span className={label}>{t("currency")}</span>
              <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={field}>
                {OFFER_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block">
            <span className={label}>{t("discount")}</span>
            <input value={discount} onChange={(e) => setDiscount(e.target.value)} className={`${field} num`} inputMode="decimal" />
            <span className="block text-[12.5px] text-muted mt-1">{t("discountHint")}</span>
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className={label}>{t("minQty")}</span>
              <input value={minQty} onChange={(e) => setMinQty(e.target.value)} className={`${field} num`} inputMode="decimal" />
            </label>
            <label className="block">
              <span className={label}>{t("unit")}</span>
              <select value={unit} onChange={(e) => setUnit(e.target.value)} className={field}>
                {OFFER_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {tu(u)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block">
            <span className={label}>{t("country")}</span>
            <input
              value={country}
              onChange={(e) => setCountry(e.target.value.toUpperCase().slice(0, 2))}
              className={field}
              placeholder="CH"
            />
            <span className="block text-[12.5px] text-muted mt-1">{t("countryHint")}</span>
          </label>

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className={label}>{t("validFrom")}</span>
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={field} />
            </label>
            <label className="block">
              <span className={label}>{t("validTo")}</span>
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={field} />
            </label>
          </div>
          <span className="block text-[12.5px] text-muted">{t("datesHint")}</span>

          <label className="block">
            <span className={label}>{t("note")}</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} className={field} />
          </label>

          {error ? <p className="text-[12.5px] text-rose-400">{t(`error.${error}`)}</p> : null}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={pending} onClick={submit} className={ADMIN_BUTTON}>
              {t("save")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setAdding(false);
                setEditing(null);
                setError(null);
              }}
              className={ADMIN_BUTTON_SECONDARY}
            >
              {t("cancel")}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={pending} onClick={() => openForm(null)} className={ADMIN_BUTTON}>
          {t("add")}
        </button>
      )}

      <div className="rounded-xl border border-line p-3 space-y-2">
        <div className="text-[13px] font-semibold">{t("rrpTitle")}</div>
        <p className="text-[12.5px] text-muted leading-relaxed">{t("rrpHint")}</p>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className={label}>{t("rrpPrice")}</span>
            <input value={rrpPrice} onChange={(e) => setRrpPrice(e.target.value)} className={`${field} num`} inputMode="decimal" />
          </label>
          <label className="block">
            <span className={label}>{t("currency")}</span>
            <select value={rrpCurrency} onChange={(e) => setRrpCurrency(e.target.value)} className={field}>
              {OFFER_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button
          type="button"
          disabled={pending}
          onClick={() => run(() => saveRrp(companyId, productId, rrpPrice, rrpCurrency))}
          className={ADMIN_BUTTON_SECONDARY}
        >
          {t("rrpSave")}
        </button>
      </div>

      <div className="space-y-2">
        <div className="text-[13px] font-semibold">{t("requestsTitle")}</div>
        {requests.length === 0 ? <p className="text-[12.5px] text-muted">{t("requestsEmpty")}</p> : null}
        {[...open, ...closed].map((r) => (
          <PriceRequestCard
            key={r.id}
            request={r}
            side="OWNER"
            companyId={companyId}
            onMove={movePriceRequest}
            onAccept={acceptPrice}
            onClose={closePrice}
          />
        ))}
      </div>
    </div>
  );
}
