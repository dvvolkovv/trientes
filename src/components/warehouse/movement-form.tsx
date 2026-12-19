"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { recordMovement } from "@/app/actions/warehouses";
import { MOVE_KINDS } from "@/lib/warehouse/rules";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";
import { intlLocale } from "@/lib/locales";

export type MoveWarehouse = { id: string; name: string; kind: string };
export type MoveProduct = {
  id: string;
  name: string;
  /** Валюта предложения — умолчание валюты закупки у этого товара (слайс HI). */
  currency?: string | null;
};
/** Партия товара (слайс EY): код, срок и остаток по складам. */
export type MoveLot = {
  lotId: string;
  productId: string;
  code: string;
  expiresAt: Date | null;
  stock: Record<string, number>;
  /**
   * Отозвана производителем (слайс EZ). Из выбора **не убирается**: её надо списать и
   * принять обратно от покупателей — платформа ничего не стирает (правило EY). Но названа
   * отзывом, иначе кладовщик спишет её «как просрочку».
   */
  recalled?: boolean;
};

/**
 * Движение склада. Перевозчик — не украшение: названный перевозчик превращает
 * перемещение в путь, и товар списывается с источника, но приёмнику не зачисляется,
 * пока его не приняли.
 */
export function MovementForm({
  companyId,
  warehouses,
  products,
  lots = [],
  tracked = [],
  defaultWarehouseId,
  fixedKind,
}: {
  companyId: string;
  warehouses: MoveWarehouse[];
  products: MoveProduct[];
  /**
   * Партии (слайс EY). У прихода партию **называют кодом** — её набирают стоя у полки с
   * коробкой в руках; у расхода и перемещения выбирают из тех, что уже есть.
   */
  lots?: MoveLot[];
  /**
   * Товары с включённым учётом партий (слайс EY): у них «без партии» не предлагается —
   * действие всё равно отвергнет такое движение (правило BI «обманка хуже отказа»).
   */
  tracked?: readonly string[];
  defaultWarehouseId?: string;
  /**
   * Мастер создания (слайс DK) кладёт первый приход на полку: вид движения и товар там
   * уже известны, и выбор из четырёх видов был бы вопросом, на который человек ответа не
   * ждёт. Сама запись остаётся этой же формой — второго автора движения не заводим.
   */
  fixedKind?: string;
}) {
  const t = useTranslations("warehouses");
  // Язык страницы, а не язык браузера: живой прогон EY поймал «12/8/2026» в русском
  // списке партий — та же болезнь, что срок приглашения в DD.
  const locale = useLocale();
  const router = useRouter();
  const [kind, setKind] = useState<string>(fixedKind ?? "RECEIPT");
  const [productId, setProductId] = useState(products[0]?.id ?? "");
  const [fromId, setFromId] = useState(defaultWarehouseId ?? "");
  const [toId, setToId] = useState(defaultWarehouseId ?? "");
  const [qty, setQty] = useState("");
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [expected, setExpected] = useState("");
  const [note, setNote] = useState("");
  const [lotId, setLotId] = useState("");
  const [lotCode, setLotCode] = useState("");
  const [lotExpiresAt, setLotExpiresAt] = useState("");
  // Себестоимость партии (слайс HI). Валюта — тот же список, что у цены предложения:
  // второй список разошёлся бы с первым (болезнь AU).
  const [unitCost, setUnitCost] = useState("");
  // Валюта закупки: пока человек её не трогал, берётся валюта предложения выбранного
  // товара. Первая валюта списка была бы молчаливой подменой — себестоимость записалась
  // бы «в долларах» у продавца, торгующего в евро, и маржа не посчиталась бы вовсе
  // (поймано живым прогоном).
  const [costCurrency, setCostCurrency] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";

  const needsFrom = kind === "ISSUE" || kind === "TRANSFER";
  const needsTo = kind === "RECEIPT" || kind === "TRANSFER" || kind === "ADJUST";
  const isTransfer = kind === "TRANSFER";
  // Партии этого товара: у расхода и перемещения — те, что лежат на складе-источнике, в
  // порядке FEFO (сперва истекающие). У прихода выбор не нужен: там партию называют кодом.
  const productLots = lots
    .filter((l) => l.productId === productId)
    .sort((a, b) => (a.expiresAt?.getTime() ?? Infinity) - (b.expiresAt?.getTime() ?? Infinity));
  const sourceLots = needsFrom && fromId ? productLots.filter((l) => (l.stock[fromId] ?? 0) > 0) : productLots;
  // Партия обязательна — значит и выбор без неё не предлагаем. У поправки она не нужна:
  // пересчёт вправе найти дыру и в остатке без партии.
  const lotNeeded = tracked.includes(productId) && kind !== "ADJUST";
  // Умолчание валюты закупки — валюта предложения выбранного товара; нет предложения —
  // первая из списка (другого источника у нас нет, и это честнее молчаливого доллара).
  const offerCurrency = products.find((p) => p.id === productId)?.currency ?? OFFER_CURRENCIES[0];

  return (
    <div className="border border-hairline rounded-lg p-4 space-y-3">
      {fixedKind ? null : <h2 className="text-sm font-medium">{t("moveHeading")}</h2>}

      <div className="grid md:grid-cols-2 gap-3">
        {fixedKind ? null : (
          <label className="block space-y-1">
            <span className={label}>{t("moveKind")}</span>
            <select value={kind} onChange={(e) => setKind(e.target.value)} className={field}>
              {MOVE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`moveKinds.${k}`)}
                </option>
              ))}
            </select>
          </label>
        )}

        {fixedKind && products.length === 1 ? null : (
          <label className="block space-y-1">
            <span className={label}>{t("product")}</span>
            <select value={productId} onChange={(e) => setProductId(e.target.value)} className={field}>
              {products.length === 0 ? <option value="">{t("noProducts")}</option> : null}
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}

        {needsFrom ? (
          <label className="block space-y-1">
            <span className={label}>{t("from")}</span>
            <select value={fromId} onChange={(e) => setFromId(e.target.value)} className={field}>
              <option value="">—</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {needsTo ? (
          <label className="block space-y-1">
            <span className={label}>{kind === "ADJUST" ? t("warehouse") : t("to")}</span>
            <select value={toId} onChange={(e) => setToId(e.target.value)} className={field}>
              <option value="">—</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <label className="block space-y-1">
          <span className={label}>{t("qty")}</span>
          <input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" className={`${field} num`} />
        </label>

        {isTransfer ? (
          <>
            <label className="block space-y-1">
              <span className={label}>{t("carrier")}</span>
              <input
                value={carrier}
                onChange={(e) => setCarrier(e.target.value)}
                placeholder={t("carrierPlaceholder")}
                className={field}
              />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t("tracking")}</span>
              <input value={tracking} onChange={(e) => setTracking(e.target.value)} className={`${field} num`} />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t("expectedAt")}</span>
              <input type="date" value={expected} onChange={(e) => setExpected(e.target.value)} className={field} />
            </label>
          </>
        ) : null}

        {kind === "RECEIPT" ? (
          <>
            <label className="block space-y-1">
              <span className={label}>{t("lotCode")}</span>
              <input
                value={lotCode}
                onChange={(e) => setLotCode(e.target.value)}
                placeholder={t("lotCodePlaceholder")}
                className={field}
              />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t("lotExpiresAt")}</span>
              <input
                type="date"
                value={lotExpiresAt}
                onChange={(e) => setLotExpiresAt(e.target.value)}
                className={field}
              />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t("unitCost")}</span>
              <input
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                placeholder={t("unitCostPlaceholder")}
                className={`${field} num`}
                inputMode="decimal"
              />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t("costCurrency")}</span>
              <select
                value={costCurrency ?? offerCurrency}
                onChange={(e) => setCostCurrency(e.target.value)}
                className={field}
              >
                {OFFER_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <label className="block space-y-1">
            <span className={label}>{t("lot")}</span>
            <select value={lotId} onChange={(e) => setLotId(e.target.value)} className={field}>
              <option value="">{lotNeeded ? t("lotPick") : t("lotAny")}</option>
              {sourceLots.map((l) => (
                <option key={l.lotId} value={l.lotId}>
                  {l.code}
                  {needsFrom && fromId ? ` · ${l.stock[fromId] ?? 0}` : ""}
                  {l.recalled ? ` · ${t("lotRecalled")}` : ""}
                  {l.expiresAt ? ` · ${l.expiresAt.toLocaleDateString(intlLocale(locale))}` : ""}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="block space-y-1 md:col-span-2">
          <span className={label}>{kind === "ADJUST" ? t("reason") : t("note")}</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={field} />
        </label>
      </div>

      {isTransfer ? <p className="text-[11px] text-muted">{t("carrierNote")}</p> : null}
      {kind === "ADJUST" ? <p className="text-[11px] text-muted">{t("adjustNote")}</p> : null}
      {/* Себестоимость принадлежит партии: без кода партии её некуда положить, и действие
          отвечает это словами. Новый приход с ценой перезаписывает её — это цена
          последнего привоза (решение 5 спеки HI). */}
      {kind === "RECEIPT" ? <p className="text-[11px] text-muted">{t("unitCostNote")}</p> : null}

      <button
        type="button"
        disabled={pending || !productId || (lotNeeded && !lotId && kind !== "RECEIPT")}
        onClick={() => {
          setError(null);
          setDone(null);
          start(async () => {
            const r = await recordMovement(companyId, {
              kind,
              productId,
              fromWarehouseId: needsFrom ? fromId || null : null,
              toWarehouseId: needsTo ? toId || null : null,
              qty,
              carrierName: isTransfer ? carrier || null : null,
              trackingCode: isTransfer ? tracking || null : null,
              expectedAt: isTransfer && expected ? expected : null,
              note: note || null,
              // Партия: у прихода — названная кодом (заводится, если такой ещё нет), у
              // остальных видов — выбранная из имеющихся.
              lotId: kind === "RECEIPT" ? null : lotId || null,
              lotCode: kind === "RECEIPT" ? lotCode || null : null,
              lotExpiresAt: kind === "RECEIPT" ? lotExpiresAt || null : null,
              // Себестоимость называет только приход: расход списывает то, что лежит.
              unitCost: kind === "RECEIPT" ? unitCost || null : null,
              costCurrency: kind === "RECEIPT" ? (costCurrency ?? offerCurrency) : null,
            });
            if (r.ok) {
              setQty("");
              setNote("");
              setLotCode("");
              setLotExpiresAt("");
              setDone(r.status === "IN_TRANSIT" ? "transit" : "done");
              router.refresh();
            } else {
              setError(r.reason);
            }
          });
        }}
        className="w-full md:w-auto h-12 px-4 rounded-md bg-accent text-accent-foreground text-sm font-medium disabled:opacity-50"
      >
        {t("record")}
      </button>

      {lotNeeded && !lotId && kind !== "RECEIPT" ? (
        <p className="text-[12px] text-muted">{t("lotNeededHint")}</p>
      ) : null}
      {done ? <p className="text-[13px] text-accent">{t(`recorded.${done}`)}</p> : null}
      {error ? <p className="text-[13px] text-red-500">{t(`error.${error}`)}</p> : null}
    </div>
  );
}
