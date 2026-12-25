"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { recordSale } from "@/app/actions/sales";
import { checkCertificateAtTill } from "@/app/actions/certificates";
import { QrButton } from "@/components/qr-button";
import type { BrandQr } from "@/lib/brand-qr";
import { ShareButton } from "@/components/share-button";
import {
  SALE_PAYMENTS,
  MAX_SALE_LINES,
  isService,
  parseQty,
  saleTotals,
  type SaleLineValue,
} from "@/lib/sales/rules";
import { parseAmount } from "@/lib/products/offers-rules";
import { hasPublicPrice, isPriceMode, tierPrice } from "@/lib/products/price-modes";
import { activeSale, applySale, type SalePromoRow } from "@/lib/promos/offer-sale";
import { lineTax, type TaxRegime } from "@/lib/tax/vat";
import { lotState, pickFefo } from "@/lib/warehouse/lots";
import { intlLocale } from "@/lib/locales";

export type TillItem = {
  productId: string;
  name: string;
  unit: string;
  currency: string;
  listPrice: number;
  cashbackPercent: number | null;
  /** Ставка налога, включённого в цену (слайс DR). Пусто — налога в строке нет. */
  taxPercent: number | null;
  /** Услуга: остатка у неё нет вовсе, и это не ноль. */
  service: boolean;
  /** Абонемент (слайс DJ): продажа такой строки выпускает его и шлёт код письмом. */
  pass: boolean;
  /**
   * Готовые условия по странам (слайс EI): ключ — код страны, пустой ключ — условия
   * самого предложения. Числа посчитал сервер; браузер только выбирает нужную страну по
   * выбранной полке, а запись делает та же серверная функция — расхождения нет.
   */
  byCountry: Record<string, { price: number; currency: string; taxPercent: number | null; cashbackPercent: number | null }>;
  /** Режим цены и ступени (слайс ER): предпросмотр считает их той же функцией, что сервер. */
  priceMode?: string;
  priceTiers?: readonly { minQty: number; price: number | null; discountPercent: number | null }[];
  /**
   * Живая акция продавца (слайс EU) и действующая ставка кэшбэка при ней. Применяется в
   * браузере той же функцией и в том же порядке, что на сервере, и только на полке, к
   * которой она привязана: расчёт один, копий нет.
   */
  sale?: SalePromoRow | null;
  saleCashbackPercent?: number | null;
  /**
   * Учёт партий у этого предложения (слайс EY). Включён — строка обязана назвать партию,
   * и касса подставляет ту, у которой ближе срок (FEFO). Просроченная не предлагается и
   * не продаётся: остаток, который нельзя продать, наличием не является.
   */
  lotTracking?: boolean;
};

/** Партия на полке: касса видит код, срок и остаток именно этой партии (слайс EY). */
export type TillLot = {
  lotId: string;
  code: string;
  expiresAt: Date | null;
  qty: number;
  /** Отозвана производителем (слайс EZ): видна и отключена со своими словами. */
  recallId: string | null;
};

/** Полка кассы. `country` решает, по каким условиям продаём (ТЗ WPP 12.5, слайс EI). */
export type TillShelf = { id: string; name: string; pointName: string | null; country: string | null };

type Draft = { productId: string; qty: string; price: string; lotId: string };

/**
 * Касса. Цена подставляется из предложения продавца и может быть **понижена** — продажа
 * по согласованной цене бывает; скидка тогда выводится вычитанием, а не вводится вторым
 * числом. Поднять выше витринной нельзя: витрина — обещание покупателю.
 *
 * Суммы на экране считает та же `saleTotals`, что пишет чек: вторая формула в браузере
 * разошлась бы с серверной, и человек увидел бы не то, что записано.
 */
export function TillForm({
  companyId,
  locale,
  shelves,
  items,
  stock,
  lots,
  taxRegime,
  brand,
}: {
  companyId: string;
  locale: string;
  /** Фирменный вид кода копии чека (слайс HD). */
  brand?: BrandQr;
  shelves: TillShelf[];
  items: TillItem[];
  /** Режим продавца (слайс DR): он сильнее ставки позиции. */
  taxRegime: TaxRegime;
  /** Остатки по полкам: `stock[полка][товар]`. Просроченные партии в них не входят. */
  stock: Record<string, Record<string, number>>;
  /** Партии по полкам: `lots[полка][товар]` (слайс EY). Просроченные помечены сроком. */
  lots: Record<string, Record<string, TillLot[]>>;
}) {
  const t = useTranslations("cabinetSales");
  const unit = useTranslations("offers.units");
  const router = useRouter();
  const [shelfId, setShelfId] = useState(shelves[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [lines, setLines] = useState<Draft[]>([]);
  const [payment, setPayment] = useState<string>("CASH");
  const [coin, setCoin] = useState("");
  const [rate, setRate] = useState("");
  const [coinAmount, setCoinAmount] = useState("");
  // Слайс CR: адрес получения и хеш транзакции — факты для книги криптоучёта. Оба
  // необязательны: кассир знает их не всегда, а требовать то, чего он не знает, значит
  // заставить его набрать что попало.
  const [payAddress, setPayAddress] = useState("");
  const [payTxHash, setPayTxHash] = useState("");
  const [note, setNote] = useState("");
  const [passEmail, setPassEmail] = useState("");
  const [passName, setPassName] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Подарочный сертификат (слайс IU): код, проверенный остаток и отказ проверки.
  const [certCode, setCertCode] = useState("");
  const [cert, setCert] = useState<{ number: number; balance: number; currency: string } | null>(null);
  const [certError, setCertError] = useState<string | null>(null);
  const [certPending, startCert] = useTransition();
  const [done, setDone] = useState<{
    number: number;
    url: string;
    id: string;
    passCodes: { number: number; code: string; name: string }[];
  } | null>(null);
  const [pending, start] = useTransition();

  // Условия страны выбранной полки: цена, ставка налога и ставка кэшбэка (слайс EI).
  // Страны у полки нет — условия предложения как есть.
  const shelfCountry = shelves.find((w) => w.id === shelfId)?.country ?? null;
  const termsOf = (i: TillItem) => (shelfCountry ? (i.byCountry[shelfCountry] ?? i.byCountry[""]) : i.byCountry[""]);
  const byId = useMemo(
    () =>
      new Map(
        items.map((i) => {
          const t = termsOf(i);
          return [i.productId, { ...i, listPrice: t.price, currency: t.currency, taxPercent: t.taxPercent, cashbackPercent: t.cashbackPercent }];
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, shelfCountry],
  );
  const chosen = useMemo(() => new Set(lines.map((l) => l.productId)), [lines]);
  // Поля покупателя показываются только когда в чеке есть абонемент: спрашивать адрес у
  // продажи пачки чая незачем (правило BI «обманка хуже отказа»).
  const hasPass = useMemo(
    () => lines.some((l) => items.find((i) => i.productId === l.productId)?.pass),
    [lines, items],
  );
  // Уже набранное в подсказках не предлагается: второй раз тот же товар — это
  // количество в его строке, а не вторая строка (правило `duplicate_line`).
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pool = [...byId.values()].filter((i) => !chosen.has(i.productId));
    if (!q) return pool.slice(0, 8);
    return pool.filter((i) => i.name.toLowerCase().includes(q)).slice(0, 8);
  }, [byId, query, chosen]);

  /**
   * Цена, которую кассир видит в подсказке и в поле строки: ступень по количеству и
   * **скидка акции** (слайс EU) — тем же порядком, что считает чек. Без акции подсказка
   * показывала 20 €, а чек писал 17 €: ровно тот дефект, который живой прогон ER нашёл у
   * договорного режима («цена в списке читается как «продаём по столько»»).
   */
  const shownPrice = (item: TillItem & { listPrice: number }, qty: number) => {
    const mode = isPriceMode(item.priceMode) ? item.priceMode : "FIXED";
    const tier = tierPrice({ price: item.listPrice, priceMode: mode, priceTiers: item.priceTiers }, qty).price;
    const sale = activeSale(item.sale, new Date(), shelfId || null);
    return applySale({ price: tier, cashbackPercent: null, promo: sale, at: new Date() }).price;
  };

  /** Предпросмотр сумм: те же правила, что на сервере. */
  const preview = useMemo(() => {
    const values: SaleLineValue[] = [];
    for (const l of lines) {
      const item = byId.get(l.productId);
      if (!item) continue;
      const qty = parseQty(l.qty) ?? 0;
      // Цена ступени по количеству — той же чистой функцией, что считает сервер: вторая
      // копия правила в браузере разошлась бы с первой (урок BX).
      const mode = isPriceMode(item.priceMode) ? item.priceMode : "FIXED";
      const tier = tierPrice({ price: item.listPrice, priceMode: mode, priceTiers: item.priceTiers }, qty || 1).price;
      // Акция продавца — тем же правилом и в том же порядке, что на сервере: ступень по
      // количеству, потом скидка акции, и только на той полке, к которой она привязана
      // (слайс EU). Вторая копия порядка разошлась бы с первой (урок BX).
      const sale = activeSale(item.sale, new Date(), shelfId || null);
      const listPrice = applySale({ price: tier, cashbackPercent: null, promo: sale, at: new Date() }).price;
      const rate = sale && item.saleCashbackPercent != null ? item.saleCashbackPercent : item.cashbackPercent;
      const typed = l.price.trim();
      const price = typed ? (parseAmount(typed) ?? listPrice) : listPrice;
      const sum = Math.round(price * qty * 100) / 100;
      // Налог предпросмотра считает то же правило, что пишет чек; режим предприятия
      // приходит пропсом, и у неплательщика налога нет вовсе (слайс DR).
      const tax = lineTax(sum, item.taxPercent ?? null, taxRegime);
      values.push({
        productId: item.productId,
        name: item.name,
        unit: item.unit,
        qty,
        // Прейскуранта у договорного режима нет: иначе предпросмотр показал бы скидку
        // там, где витрина ничего не обещала (тот же дефект, что в правилах кассы).
        listPrice: hasPublicPrice(mode) ? listPrice : price,
        price: hasPublicPrice(mode) ? Math.min(price, listPrice) : price,
        cashbackPercent: rate,
        cashbackAmount: rate ? Math.round(((sum * rate) / 100) * 100) / 100 : 0,
        taxPercent: tax.percent,
        taxAmount: tax.tax,
        stocked: !isService(item.unit),
        salePromoId: sale?.id ?? null,
        lotId: l.lotId || null,
        lotCode: null,
        lotExpiresAt: null,
      });
    }
    const currency = values[0]
      ? byId.get(values[0].productId)!.currency
      : (items[0] ? termsOf(items[0]).currency : "EUR");
    return saleTotals(currency, values);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, byId, items, taxRegime, shelfCountry, shelfId]);

  const money = (value: number) =>
    new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency: preview.currency }).format(value);

  // Сколько спишется — считается здесь заново от остатка: строки чека могли поменяться
  // после проверки. Решает всё равно сервер при записи.
  const certApplied =
    cert && cert.currency === preview.currency ? Math.round(Math.min(cert.balance, preview.total) * 100) / 100 : 0;
  const certRest = Math.round((preview.total - certApplied) * 100) / 100;
  const certCovers = Boolean(cert) && certApplied > 0 && certRest <= 0;

  function checkCert() {
    setCertError(null);
    setCert(null);
    startCert(async () => {
      const res = await checkCertificateAtTill(companyId, certCode, preview.total, preview.currency);
      if (!res.ok) {
        setCertError(res.reason);
        return;
      }
      setCert({ number: res.number, balance: res.balance, currency: res.currency });
    });
  }

  const field =
    "w-full rounded-[10px] border border-hairline bg-card px-3 py-2 text-[16px] md:text-[14px]";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";

  /** Партии этого товара на выбранной полке — в порядке FEFO, просрочка в конце. */
  const lotsOf = (productId: string): TillLot[] => lots[shelfId]?.[productId] ?? [];

  function add(productId: string) {
    if (lines.length >= MAX_SALE_LINES) return;
    // Партия с ближайшим сроком подставляется сама (FEFO): сервер считает тем же
    // правилом, браузер только показывает выбор. Просроченная не подставляется.
    const pick = pickFefo(
      lotsOf(productId).map((l) => ({
        lotId: l.lotId,
        code: l.code,
        expiresAt: l.expiresAt,
        qty: l.qty,
        recallId: l.recallId,
      })),
    );
    setLines((prev) => [...prev, { productId, qty: "1", price: "", lotId: pick?.lotId ?? "" }]);
    setQuery("");
    setError(null);
  }

  function submit() {
    setError(null);
    start(async () => {
      const res = await recordSale(companyId, locale, {
        warehouseId: shelfId || null,
        lines: lines.map((l) => ({ productId: l.productId, qty: l.qty, price: l.price, lotId: l.lotId || null })),
        payment: certCovers ? "CASH" : payment,
        certificateCode: cert ? certCode : null,
        payCoin: payment === "CRYPTO" ? coin : null,
        payRate: payment === "CRYPTO" ? rate : null,
        payCoinAmount: payment === "CRYPTO" ? coinAmount : null,
        payAddress: payment === "CRYPTO" ? payAddress : null,
        payTxHash: payment === "CRYPTO" ? payTxHash : null,
        payNote: null,
        note: note || null,
        passEmail: passEmail || null,
        passName: passName || null,
      });
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setDone({ number: res.number, url: res.url, id: res.id, passCodes: res.passCodes });
      setLines([]);
      setNote("");
      setPassEmail("");
      setPassName("");
      setCertCode("");
      setCert(null);
      setCoin("");
      setRate("");
      setCoinAmount("");
      setPayAddress("");
      setPayTxHash("");
      router.refresh();
    });
  }

  if (done) {
    return (
      <div className="rounded-[14px] border border-hairline bg-card p-4">
        <h2 className="text-[15px] font-semibold">{t("doneHeading", { number: done.number })}</h2>
        <p className="mt-1 text-[12.5px] leading-snug text-muted">{t("doneHint")}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <QrButton
            text={done.url}
            brand={brand}
            className="min-h-12 flex-1 rounded-[12px] border border-hairline px-4 text-[13px] font-medium hover:border-accent"
          />
          <ShareButton
            payload={{ title: t("shareTitle"), text: t("shareText", { number: done.number }), url: done.url }}
            className="min-h-12 flex-1 rounded-[12px] border border-hairline px-4 text-[13px] font-medium hover:border-accent"
          />
        </div>
        <p className="mt-2 break-all text-[11px] leading-snug text-muted">{done.url}</p>

        {done.passCodes.length > 0 ? (
          <div className="mt-3 space-y-1 rounded-[12px] border border-accent/40 p-3">
            <p className="text-[13px] font-semibold">{t("passCodes")}</p>
            <ul className="space-y-1">
              {done.passCodes.map((c) => (
                <li key={c.number} className="num text-[15px] tracking-[0.12em]">
                  #{c.number} · {c.code}
                </li>
              ))}
            </ul>
            <p className="text-[12px] leading-snug text-muted">{t("passCodesHint")}</p>
          </div>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <Link
            href={`/${locale}/cabinet/companies/${companyId}/sales/${done.id}`}
            className="min-h-12 flex-1 rounded-[12px] border border-hairline px-4 text-[13px] font-medium flex items-center justify-center hover:border-accent"
          >
            {t("openReceipt")}
          </Link>
          <button
            type="button"
            onClick={() => setDone(null)}
            className="min-h-12 flex-1 rounded-[12px] bg-accent px-4 text-[13px] font-semibold text-background"
          >
            {t("newSale")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-[14px] border border-hairline bg-card p-4">
      <h2 className="text-[15px] font-semibold">{t("tillHeading")}</h2>

      {shelves.length > 0 ? (
        <label className="mt-3 block space-y-1">
          <span className={label}>{t("shelf")}</span>
          <select value={shelfId} onChange={(e) => setShelfId(e.target.value)} className={field}>
            <option value="">{t("noShelf")}</option>
            {shelves.map((s) => (
              <option key={s.id} value={s.id}>
                {s.pointName ? `${s.name} · ${s.pointName}` : s.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="mt-3 text-[12.5px] leading-snug text-muted">{t("noShelves")}</p>
      )}

      <label className="mt-3 block space-y-1">
        <span className={label}>{t("find")}</span>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("findPlaceholder")}
          className={field}
        />
      </label>

      {found.length > 0 ? (
        <ul className="mt-2 flex flex-col gap-1">
          {found.map((i) => (
            <li key={i.productId}>
              <button
                type="button"
                onClick={() => add(i.productId)}
                className="min-h-12 w-full rounded-[10px] border border-hairline px-3 text-start text-[13px] hover:border-accent"
              >
                <span className="block truncate">{i.name}</span>
                <span className="block text-[11.5px] text-muted num">
                  {/* У договорного режима публичной цены нет вовсе (слайс ER): «12,00 €»
                      читалось бы как «продаём по 12», а продавец этого не обещал. */}
                  {hasPublicPrice(isPriceMode(i.priceMode) ? i.priceMode : "FIXED")
                    ? new Intl.NumberFormat(intlLocale(locale), { style: "currency", currency: i.currency }).format(
                        shownPrice(i, 1),
                      )
                    : t("negotiablePrice")}
                  {" / "}
                  {unit(i.unit)}
                  {i.service
                    ? ` · ${t("serviceLine")}`
                    : ` · ${t("onShelf", { qty: stock[shelfId]?.[i.productId] ?? 0 })}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : items.length === 0 ? (
        <p className="mt-2 text-[12.5px] leading-snug text-muted">{t("noOffers")}</p>
      ) : null}

      {lines.length > 0 ? (
        <ul className="mt-4 flex flex-col gap-2 border-t border-hairline pt-3">
          {lines.map((l, idx) => {
            const item = byId.get(l.productId);
            if (!item) return null;
            return (
              <li key={l.productId} className="rounded-[10px] border border-hairline p-2">
                <div className="flex items-start gap-2">
                  <span className="min-w-0 flex-1 truncate text-[13px]">{item.name}</span>
                  <button
                    type="button"
                    onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="min-h-11 shrink-0 rounded-[10px] border border-hairline px-3 text-[12px] text-muted hover:border-accent"
                  >
                    {t("removeLine")}
                  </button>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className={label}>{t("qty")}</span>
                    <input
                      value={l.qty}
                      inputMode="decimal"
                      onChange={(e) =>
                        setLines((prev) => prev.map((p, i) => (i === idx ? { ...p, qty: e.target.value } : p)))
                      }
                      className={field}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className={label}>{t("price")}</span>
                    <input
                      value={l.price}
                      inputMode="decimal"
                      placeholder={
                        hasPublicPrice(isPriceMode(item.priceMode) ? item.priceMode : "FIXED")
                          ? String(shownPrice(item, parseQty(l.qty) ?? 1))
                          : t("negotiablePrice")
                      }
                      onChange={(e) =>
                        setLines((prev) => prev.map((p, i) => (i === idx ? { ...p, price: e.target.value } : p)))
                      }
                      className={field}
                    />
                  </label>
                </div>
                {item.lotTracking ? (
                  <label className="mt-2 block space-y-1">
                    <span className={label}>{t("lot")}</span>
                    <select
                      value={l.lotId}
                      onChange={(e) =>
                        setLines((prev) => prev.map((p, i) => (i === idx ? { ...p, lotId: e.target.value } : p)))
                      }
                      className={field}
                    >
                      <option value="">{t("lotPick")}</option>
                      {lotsOf(item.productId).map((lot) => {
                        const state = lotState({ expiresAt: lot.expiresAt, recallId: lot.recallId });
                        return (
                          <option
                            key={lot.lotId}
                            value={lot.lotId}
                            disabled={state === "expired" || state === "recalled"}
                          >
                            {lot.code}
                            {" · "}
                            {t("lotQty", { qty: lot.qty })}
                            {/* Отозванная партия названа отзывом, а не сроком: «просрочена»
                                и «отозвана производителем» — разные вещи (правило BG). */}
                            {state === "recalled" ? ` · ${t("lotRecalled")}` : null}
                            {lot.expiresAt && state !== "recalled"
                              ? ` · ${
                                  state === "expired"
                                    ? t("lotExpired", { date: lot.expiresAt.toLocaleDateString(intlLocale(locale)) })
                                    : t("lotExpires", { date: lot.expiresAt.toLocaleDateString(intlLocale(locale)) })
                                }`
                              : ""}
                          </option>
                        );
                      })}
                    </select>
                    {lotsOf(item.productId).length === 0 ? (
                      <span className="block text-[11.5px] leading-snug text-muted">{t("lotNone")}</span>
                    ) : null}
                  </label>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      <div className="mt-4 space-y-2 border-t border-hairline pt-3">
        <span className={label}>{t("certificate.heading")}</span>
        <div className="flex gap-2">
          <input
            value={certCode}
            onChange={(e) => {
              setCertCode(e.target.value);
              setCert(null);
              setCertError(null);
            }}
            placeholder="TRN-XXXX-XXXX"
            autoCapitalize="characters"
            spellCheck={false}
            className={`${field} min-w-0 flex-1`}
          />
          <button
            type="button"
            onClick={checkCert}
            disabled={certPending || certCode.trim() === "" || lines.length === 0}
            className="min-h-12 shrink-0 rounded-[10px] border border-hairline px-3 text-[13px] hover:border-accent disabled:opacity-50"
          >
            {t("certificate.check")}
          </button>
        </div>
        {lines.length === 0 && certCode.trim() !== "" ? (
          <p className="text-[11.5px] leading-snug text-muted">{t("certificate.addLinesFirst")}</p>
        ) : null}
        {certError ? (
          <p className="text-[12.5px] leading-snug text-danger">{t(`certificate.error.${certError}`)}</p>
        ) : null}
        {cert ? (
          cert.currency !== preview.currency ? (
            <p className="text-[12.5px] leading-snug text-danger">{t("certificate.error.certificate_currency")}</p>
          ) : (
            <p className="text-[12.5px] leading-snug">
              {t("certificate.applied", {
                number: cert.number,
                amount: money(certApplied),
                balance: money(Math.round((cert.balance - certApplied) * 100) / 100),
              })}
              {certCovers ? ` ${t("certificate.covers")}` : ` ${t("certificate.rest", { rest: money(certRest) })}`}
            </p>
          )
        ) : null}
      </div>

      {certCovers ? null : (
      <fieldset className="mt-4 border-t border-hairline pt-3">
        <legend className={label}>{t("payment")}</legend>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {SALE_PAYMENTS.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPayment(p)}
              aria-pressed={payment === p}
              className={`min-h-12 rounded-[10px] border px-3 text-[13px] ${
                payment === p ? "border-accent text-accent" : "border-hairline hover:border-accent"
              }`}
            >
              {t(`paymentKind.${p}`)}
            </button>
          ))}
        </div>
      </fieldset>
      )}

      {payment === "CRYPTO" && !certCovers ? (
        <div className="mt-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className={label}>{t("coin")}</span>
              <input value={coin} onChange={(e) => setCoin(e.target.value)} placeholder="BTC" className={field} />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t("coinAmount")}</span>
              <input
                value={coinAmount}
                inputMode="decimal"
                onChange={(e) => setCoinAmount(e.target.value)}
                className={field}
              />
            </label>
          </div>
          <label className="block space-y-1">
            <span className={label}>{t("rate")}</span>
            <input value={rate} inputMode="decimal" onChange={(e) => setRate(e.target.value)} className={field} />
          </label>
          <label className="block space-y-1">
            <span className={label}>{t("payAddress")}</span>
            <input
              value={payAddress}
              onChange={(e) => setPayAddress(e.target.value)}
              autoCapitalize="none"
              spellCheck={false}
              className={field}
            />
          </label>
          <label className="block space-y-1">
            <span className={label}>{t("payTxHash")}</span>
            <input
              value={payTxHash}
              onChange={(e) => setPayTxHash(e.target.value)}
              autoCapitalize="none"
              spellCheck={false}
              className={field}
            />
          </label>
          <p className="text-[11.5px] leading-snug text-muted">{t("coinStated")}</p>
        </div>
      ) : null}

      {hasPass ? (
        <div className="mt-3 space-y-2 rounded-[12px] border border-hairline p-3">
          <p className="text-[12.5px] font-semibold">{t("passHeading")}</p>
          <label className="block space-y-1">
            <span className={label}>{t("passEmail")}</span>
            <input
              value={passEmail}
              onChange={(e) => setPassEmail(e.target.value)}
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              className={field}
            />
          </label>
          <label className="block space-y-1">
            <span className={label}>{t("passName")}</span>
            <input value={passName} onChange={(e) => setPassName(e.target.value)} className={field} />
          </label>
          <p className="text-[11.5px] leading-snug text-muted">{t("passHint")}</p>
        </div>
      ) : null}

      <label className="mt-3 block space-y-1">
        <span className={label}>{t("note")}</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>

      <dl className="mt-4 space-y-1 border-t border-hairline pt-3 text-[13px]">
        {certApplied > 0 ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t("certificate.line", { number: cert!.number })}</dt>
            <dd className="num">−{money(certApplied)}</dd>
          </div>
        ) : null}
        {preview.discount > 0 ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t("discount")}</dt>
            <dd className="num">−{money(preview.discount)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-3 text-[16px] font-semibold">
          <dt>{t("total")}</dt>
          <dd className="num">{money(preview.total)}</dd>
        </div>
        {preview.taxTotal > 0 ? (
          <div className="flex justify-between gap-3 text-[12.5px]">
            <dt className="text-muted">{t("tax")}</dt>
            <dd className="num text-muted">{money(preview.taxTotal)}</dd>
          </div>
        ) : null}
        {preview.cashbackTotal > 0 ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t("cashback")}</dt>
            <dd className="num">{money(preview.cashbackTotal)}</dd>
          </div>
        ) : null}
      </dl>

      {error ? <p className="mt-3 text-[12.5px] leading-snug text-danger">{t(`error.${error}`)}</p> : null}

      <button
        type="button"
        onClick={submit}
        disabled={pending || lines.length === 0}
        className="mt-3 min-h-12 w-full rounded-[12px] bg-accent px-4 text-[14px] font-semibold text-background disabled:opacity-50"
      >
        {pending ? t("saving") : t("record")}
      </button>
    </div>
  );
}
