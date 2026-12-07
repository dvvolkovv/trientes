"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { deleteOffer, saveOffer, setOfferStatus } from "@/app/actions/offers";
import { OFFER_CURRENCIES, OFFER_UNITS } from "@/lib/products/offers-rules";
import { kindSpec, unitsForKind } from "@/lib/products/kinds";
import { LIVE_OPENS_DEFAULT_MIN, LIVE_PLATFORMS } from "@/lib/classes/live";
import { countryTaxHint, type TaxRegime } from "@/lib/tax/vat";
import { CountryPicker } from "@/components/common/country-picker";
import { SELL_CHANNELS } from "@/lib/export-control/rules";

export type OfferInitial = {
  price: string;
  currency: string;
  unit: string;
  cashbackPercent: string;
  /** Ставка налога, включённого в цену (слайс DR). Пусто — ставки нет. */
  taxPercent: string;
  saleRules: string;
  onlineUrl: string;
  /** Согласие показать производителю свои продажи (ТЗ WPP 12.8, слайс EL). */
  shareSalesWithOwner: boolean;
  status: "ACTIVE" | "PAUSED";
  exists: boolean;
  /** Условия абонемента (слайс DJ): пусто у любого другого типа и у безлимита. */
  passVisits: string;
  passValidDays: string;
  passAppliesToProductId: string;
  /** Онлайн live (слайс DZ): платформа, комната продавца и окно раскрытия ссылки. */
  livePlatform: string;
  livePlatformCustom: string;
  liveUrl: string;
  liveOpensMin: string;
  /** Срок и правила отмены записи (слайс EA). У каждого вида услуги — свои. */
  cancelCutoffHours: string;
  cancelPolicy: string;
  /** Условия доступа к видеокурсу (слайс EC). Пусто — без срока и без ограничения. */
  courseAccessDays: string;
  courseDeviceLimit: string;
  /// Страны и каналы продаж (слайс EG, ТЗ WPP 9.3). Пустые страны означают страну
  /// предприятия: «везде» продавец не заявлял, а требовать страны задним числом значило
  /// бы погасить живые предложения.
  sellCountries: string[];
  sellChannels: string[];
  /**
   * Гарантия и возврат **продавца** (ТЗ WPP 12.6, слайс EJ). Гарантия производителя
   * правится в самом паспорте и эту не переопределяет: на карточке стоят обе.
   */
  warrantyMonths: string;
  warrantyTerms: string;
  returnDays: string;
  returnPolicy: string;
  /** Что продавец обещает, если занятие отменит он сам (только у услуг с расписанием). */
  providerCancelTerms: string;
};

/**
 * «Моё предложение» — цена, единица, ставка кэшбэка и правила продажи. Живёт на той же
 * странице, где правится паспорт: два экрана на одну вещь — две двери, через которые
 * данные расходятся.
 */
export function OfferForm({
  companyId,
  productId,
  initial,
  productKind = "GOODS",
  classOffers = [],
  taxRegime = "UNSPECIFIED",
  countryCode = null,
  onSaved,
  scope = null,
  licenseHold = null,
}: {
  companyId: string;
  productId: string;
  initial: OfferInitial;
  /** Режим продавца (слайс DR): у неплательщика поля ставки нет вовсе. */
  taxRegime?: TaxRegime;
  /** Страна предприятия — для подсказок обычных ставок; не закон, а подсказка. */
  countryCode?: string | null;
  /** Тип позиции паспорта (слайс DG): он решает, какие единицы предлагать первыми. */
  productKind?: string;
  /** Занятия этого же предприятия: к одному из них абонемент можно сузить (ТЗ 11). */
  classOffers?: { productId: string; name: string }[];
  /**
   * Мастер создания (слайс DK) ведёт человека дальше сам, как только цена сохранена:
   * иначе на шаге стояли бы две кнопки — «сохранить» и «дальше», — и человек уходил бы
   * со шага, ничего не записав.
   */
  onSaved?: () => void;
  /**
   * Что сейчас с жёстким фильтром по странам (слайс EG): какая страна разрешена, какая
   * запрещена производителем, какая ждёт его согласования. Погасшее предложение обязано
   * объяснять себя словами — тот же дефект, что кнопка рассылки без объяснения в BG.
   */
  scope?: {
    countries: string[];
    inherited: boolean;
    states: { country: string; verdict: string }[];
    hold: boolean;
    holdReason: string | null;
  } | null;
  /**
   * Лицензия на ограниченную группу (слайс EH, ТЗ WPP 12.4): у паспорта отмечены
   * алкоголь, табак или лекарства, а у предприятия нет ни одной опубликованной бумаги
   * рубрики «лицензия». Предложение гаснет, и это сказано словами со ссылкой туда, где
   * бумагу загружают, — обманки «кнопка есть, а торговли нет» не заводим (правило BI).
   */
  licenseHold?: { hold: boolean; docsHref: string } | null;
}) {
  const t = useTranslations("offers");
  const router = useRouter();
  const [price, setPrice] = useState(initial.price);
  const [currency, setCurrency] = useState(initial.currency);
  const [unit, setUnit] = useState(initial.unit);
  const [cashback, setCashback] = useState(initial.cashbackPercent);
  const [tax, setTax] = useState(initial.taxPercent);
  const [rules, setRules] = useState(initial.saleRules);
  const [shareSales, setShareSales] = useState(initial.shareSalesWithOwner);
  // Страны продаж: пусто — подставляем страну предприятия. Не «везде»: продавец такого
  // не заявлял, а пустое поле у нового предложения читается как «там, где я стою».
  const [countries, setCountries] = useState<string[]>(
    initial.sellCountries.length > 0 ? initial.sellCountries : countryCode ? [countryCode] : [],
  );
  const [channels, setChannels] = useState<string[]>(
    initial.sellChannels.length > 0 ? initial.sellChannels : ["OFFLINE"],
  );
  const [url, setUrl] = useState(initial.onlineUrl);
  const [passVisits, setPassVisits] = useState(initial.passVisits);
  const [passValidDays, setPassValidDays] = useState(initial.passValidDays);
  const [passAppliesTo, setPassAppliesTo] = useState(initial.passAppliesToProductId);
  const [livePlatform, setLivePlatform] = useState(initial.livePlatform);
  const [livePlatformCustom, setLivePlatformCustom] = useState(initial.livePlatformCustom);
  const [liveUrl, setLiveUrl] = useState(initial.liveUrl);
  const [liveOpensMin, setLiveOpensMin] = useState(initial.liveOpensMin);
  const [cancelCutoff, setCancelCutoff] = useState(initial.cancelCutoffHours);
  const [courseDays, setCourseDays] = useState(initial.courseAccessDays);
  const [courseDevices, setCourseDevices] = useState(initial.courseDeviceLimit);
  const [cancelPolicy, setCancelPolicy] = useState(initial.cancelPolicy);
  const [warrantyMonths, setWarrantyMonths] = useState(initial.warrantyMonths);
  const [warrantyTerms, setWarrantyTerms] = useState(initial.warrantyTerms);
  const [returnDays, setReturnDays] = useState(initial.returnDays);
  const [returnPolicy, setReturnPolicy] = useState(initial.returnPolicy);
  const [providerCancel, setProviderCancel] = useState(initial.providerCancelTerms);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  const hint = countryTaxHint(countryCode);
  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";

  function run(fn: () => Promise<{ ok: boolean; reason?: string }>) {
    setError(null);
    setSaved(false);
    start(async () => {
      const r = await fn();
      if (r.ok) {
        setSaved(true);
        router.refresh();
        onSaved?.();
      } else {
        setError(r.reason ?? "failed");
      }
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <label className="block space-y-1">
          <span className={label}>{t("price")}</span>
          <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" className={`${field} num`} />
        </label>
        <label className="block space-y-1">
          <span className={label}>{t("currency")}</span>
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={field}>
            {OFFER_CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1">
          <span className={label}>{t("unit")}</span>
          {/* Единицы типа позиции — первой группой: у занятия это место, у абонемента
              посещение. Остальные остаются доступны: у живых предложений уже стоят
              единицы, выбранные до слайса DG, и отнять их значило бы запереть правку. */}
          <select value={unit} onChange={(e) => setUnit(e.target.value)} className={field}>
            <optgroup label={t("unitsForKind")}>
              {unitsForKind(productKind).map((u) => (
                <option key={u} value={u}>
                  {t(`units.${u}`)}
                </option>
              ))}
            </optgroup>
            <optgroup label={t("unitsAll")}>
              {OFFER_UNITS.filter((u) => !unitsForKind(productKind).includes(u)).map((u) => (
                <option key={u} value={u}>
                  {t(`units.${u}`)}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <label className="block space-y-1">
          <span className={label}>{t("cashback")}</span>
          <input
            value={cashback}
            onChange={(e) => setCashback(e.target.value)}
            inputMode="decimal"
            placeholder="—"
            className={`${field} num`}
          />
        </label>
      </div>

      {/* Ставка — обещание продавца, а не наша выплата: кошелька и эквайринга ещё нет. */}
      <p className="text-[11px] text-muted">{t("cashbackNote")}</p>

      {/* Налог (слайс DR). У неплательщика поля нет вовсе: он его не считает, и
          кнопка-обманка хуже отказа (правило BI). Режим меняется на карточке
          предприятия, и на это указано словами. */}
      {taxRegime === "VAT" ? (
        <div className="space-y-2 rounded-md border border-hairline p-3">
          <label className="block space-y-1">
            <span className={label}>{t("tax")}</span>
            <input
              value={tax}
              onChange={(e) => setTax(e.target.value)}
              inputMode="decimal"
              placeholder="—"
              className={`${field} num`}
            />
          </label>
          {hint ? (
            <div className="flex flex-wrap items-center gap-2">
              {hint.rates.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setTax(String(r))}
                  className="h-9 rounded-full border border-hairline px-3 text-[12.5px] num hover:border-accent/60"
                >
                  {r} %
                </button>
              ))}
              <span className="text-[11px] text-muted">{t("taxHint", { date: hint.checkedOn })}</span>
            </div>
          ) : null}
          <p className="text-[11px] leading-snug text-muted">{t("taxNote")}</p>
        </div>
      ) : (
        <p className="text-[11px] leading-snug text-muted">
          {taxRegime === "NOT_VAT" ? t("taxNotRegistered") : t("taxRegimeUnset")}
        </p>
      )}

      <label className="block space-y-1">
        <span className={label}>{t("onlineUrl")}</span>
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" className={field} />
      </label>

      {/* Доступ к видеокурсу (слайс EC): срок и число устройств. У позиции другого типа
          полей нет вовсе — обманка хуже отказа (правило BI). */}
      {productKind === "DIGITAL" ? (
        <div className="space-y-3 rounded-md border border-hairline p-3">
          <p className="text-[12.5px] font-semibold">{t("course.heading")}</p>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className={label}>{t("course.accessDays")}</span>
              <input
                value={courseDays}
                onChange={(e) => setCourseDays(e.target.value)}
                inputMode="numeric"
                className={field}
              />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t("course.deviceLimit")}</span>
              <input
                value={courseDevices}
                onChange={(e) => setCourseDevices(e.target.value)}
                inputMode="numeric"
                className={field}
              />
            </label>
          </div>
          <p className="text-[11px] text-muted">{t("course.note")}</p>
        </div>
      ) : null}

      {productKind === "PASS" ? (
        <div className="space-y-3 rounded-md border border-hairline p-3">
          <p className="text-[12.5px] font-semibold">{t("pass.heading")}</p>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className={label}>{t("pass.visits")}</span>
              <input
                value={passVisits}
                onChange={(e) => setPassVisits(e.target.value)}
                inputMode="numeric"
                className={field}
              />
            </label>
            <label className="block space-y-1">
              <span className={label}>{t("pass.validDays")}</span>
              <input
                value={passValidDays}
                onChange={(e) => setPassValidDays(e.target.value)}
                inputMode="numeric"
                className={field}
              />
            </label>
          </div>
          {classOffers.length > 0 ? (
            <label className="block space-y-1">
              <span className={label}>{t("pass.appliesTo")}</span>
              <select value={passAppliesTo} onChange={(e) => setPassAppliesTo(e.target.value)} className={field}>
                <option value="">{t("pass.anyClass")}</option>
                {classOffers.map((o) => (
                  <option key={o.productId} value={o.productId}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {/* Пустое поле — «не ограничено», а не ноль: ноль значил бы «нет посещений». */}
          <p className="text-[11px] text-muted">{t("pass.note")}</p>
        </div>
      ) : null}

      {/* Онлайн live (слайс DZ). Блок показывается у любого занятия: онлайн-слот ставится
          и в расписании очного вида, поэтому правило одно — «наличие мерится слотами», а
          не «вид варианта online». Ссылка раскрывается записавшемуся за N минут до
          начала и только в его кабинете (`liveAccess`). */}
      {kindSpec(productKind).meter === "slots" ? (
        <div className="space-y-3 rounded-md border border-hairline p-3">
          <p className="text-[12.5px] font-semibold">{t("live.heading")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className={label}>{t("live.platform")}</span>
              <select value={livePlatform} onChange={(e) => setLivePlatform(e.target.value)} className={field}>
                <option value="">{t("live.noPlatform")}</option>
                {LIVE_PLATFORMS.map((pl) => (
                  <option key={pl.key} value={pl.key}>
                    {pl.key === "other" ? t("live.otherPlatform") : pl.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className={label}>{t("live.opensMin")}</span>
              <input
                value={liveOpensMin}
                onChange={(e) => setLiveOpensMin(e.target.value)}
                inputMode="numeric"
                placeholder={String(LIVE_OPENS_DEFAULT_MIN)}
                className={`${field} num`}
              />
            </label>
          </div>
          {livePlatform === "other" ? (
            <label className="block space-y-1">
              <span className={label}>{t("live.platformName")}</span>
              <input
                value={livePlatformCustom}
                onChange={(e) => setLivePlatformCustom(e.target.value)}
                className={field}
              />
            </label>
          ) : null}
          <label className="block space-y-1">
            <span className={label}>{t("live.url")}</span>
            <input value={liveUrl} onChange={(e) => setLiveUrl(e.target.value)} placeholder="https://" className={field} />
          </label>
          <p className="text-[11px] leading-snug text-muted">{t("live.note", { min: LIVE_OPENS_DEFAULT_MIN })}</p>
          {/* Своего видеозвонка у платформы нет — и это сказано, а не умолчано. */}
          <p className="text-[11px] leading-snug text-muted">{t("live.noOwnPlatform")}</p>
        </div>
      ) : null}

      {/* Срок отмены записи (слайс EA). Он **не запрещает** отменить — отменить можно
          всегда до начала, освободившееся место лучше мёртвого (решение DI), — а помечает
          позднюю отмену и предупреждает человека словами ещё до записи. Штрафа числом мы
          не считаем: платежа по позиции нет ни одного (решения CK, BD). */}
      {kindSpec(productKind).meter === "slots" ? (
        <div className="space-y-3 rounded-md border border-hairline p-3">
          <p className="text-[12.5px] font-semibold">{t("cancel.heading")}</p>
          <label className="block space-y-1">
            <span className={label}>{t("cancel.cutoff")}</span>
            <input
              value={cancelCutoff}
              onChange={(e) => setCancelCutoff(e.target.value)}
              inputMode="numeric"
              placeholder="24"
              className={`${field} num`}
            />
          </label>
          <label className="block space-y-1">
            <span className={label}>{t("cancel.policy")}</span>
            <textarea
              value={cancelPolicy}
              onChange={(e) => setCancelPolicy(e.target.value)}
              rows={3}
              maxLength={1000}
              className={field}
            />
          </label>
          {/* Правила при отмене **со стороны исполнителя** (ТЗ WPP 12.6, слайс EJ) —
              своё поле: выше правила для отменяющего покупателя, здесь обещание
              отменяющего продавца, и смешать их значило бы смешать две стороны. */}
          <label className="block space-y-1">
            <span className={label}>{t("providerCancel.label")}</span>
            <textarea
              value={providerCancel}
              onChange={(e) => setProviderCancel(e.target.value)}
              rows={2}
              maxLength={1000}
              className={field}
            />
          </label>
          <p className="text-[11px] leading-snug text-muted">{t("cancel.note")}</p>
        </div>
      ) : null}

      {/* Гарантия и возврат продавца (ТЗ WPP 12.6, слайс EJ). Гарантия производителя
          живёт в паспорте и показывается рядом: на карточке стоят обе, и ни одна не
          переопределяет другую. Возврат — средняя ступень лестницы: страна (EI) сильнее
          этой, эта сильнее политики предприятия (BN). Выключателя публичности у гарантии
          нет — её не дают пустым полем. */}
      <div className="space-y-3 rounded-md border border-hairline p-3">
        <p className="text-[12.5px] font-semibold">{t("warranty.heading")}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className={label}>{t("warranty.months")}</span>
            <input
              value={warrantyMonths}
              onChange={(e) => setWarrantyMonths(e.target.value)}
              inputMode="numeric"
              placeholder="24"
              className={`${field} num`}
            />
          </label>
          <label className="block space-y-1">
            <span className={label}>{t("warranty.returnDays")}</span>
            <input
              value={returnDays}
              onChange={(e) => setReturnDays(e.target.value)}
              inputMode="numeric"
              placeholder="14"
              className={`${field} num`}
            />
          </label>
        </div>
        <label className="block space-y-1">
          <span className={label}>{t("warranty.terms")}</span>
          <textarea
            value={warrantyTerms}
            onChange={(e) => setWarrantyTerms(e.target.value)}
            rows={2}
            maxLength={2000}
            className={field}
          />
        </label>
        <label className="block space-y-1">
          <span className={label}>{t("warranty.returnPolicy")}</span>
          <textarea
            value={returnPolicy}
            onChange={(e) => setReturnPolicy(e.target.value)}
            rows={2}
            maxLength={2000}
            className={field}
          />
        </label>
        <p className="text-[11px] leading-snug text-muted">{t("warranty.note")}</p>
      </div>

      <label className="block space-y-1">
        <span className={label}>{t("saleRules")}</span>
        <textarea value={rules} onChange={(e) => setRules(e.target.value)} rows={3} maxLength={2000} className={field} />
      </label>

      {/* Согласие показать продажи производителю (ТЗ WPP 12.8, слайс EL). Выключено по
          умолчанию: выручка продавца — его коммерческая тайна, и платформа её хозяину
          паспорта не обещала. Производитель всё равно видит публичное — цену, страны,
          города полок и оценки, — а продажи только с этой галочки. */}
      <div className="mt-4 pt-4 border-t border-hairline space-y-2">
        <label className="flex items-start gap-3 text-[13px]">
          <input
            type="checkbox"
            checked={shareSales}
            onChange={(e) => setShareSales(e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0"
          />
          <span>{t("shareSales.label")}</span>
        </label>
        <p className="text-[11px] leading-snug text-muted">{t("shareSales.hint")}</p>
      </div>

      {/* Страны и каналы продаж (слайс EG, ТЗ WPP 9.3). Разрешение производителя
          выдаётся по каждой стране отдельно, поэтому страны спрашиваются поштучно, а не
          «регионом» словами: регион был бы нашим толкованием его решения. */}
      <div className="mt-4 pt-4 border-t border-hairline space-y-3">
        <CountryPicker
          value={countries}
          onChange={setCountries}
          label={t("countries.label")}
          hint={t("countries.hint")}
          searchPlaceholder={t("countries.search")}
          hideEmbargoed
        />
        <div className="space-y-2">
          <span className="text-[12.5px] font-semibold">{t("channels.label")}</span>
          <div className="flex flex-wrap gap-1.5">
            {SELL_CHANNELS.map((c) => {
              const on = channels.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setChannels(on ? channels.filter((x) => x !== c) : [...channels, c])}
                  className={`min-h-11 rounded-lg border px-3 py-2 text-[12.5px] ${
                    on ? "border-accent bg-accent/10 font-semibold" : "border-hairline"
                  }`}
                >
                  {t(`channels.${c}`)}
                </button>
              );
            })}
          </div>
          <p className="text-[12.5px] text-muted leading-tight">{t("channels.hint")}</p>
        </div>
        {scope ? (
          <div className="space-y-1">
            {scope.inherited ? <p className="text-[12.5px] text-muted">{t("countries.inherited")}</p> : null}
            {scope.states
              .filter((st) => st.verdict !== "allowed")
              .map((st) => (
                <p key={st.country} className="text-[12.5px] text-muted">
                  {t(`countries.verdict.${st.verdict}`, { country: st.country })}
                </p>
              ))}
            {scope.hold ? (
              <p className="text-[12.5px] font-semibold text-red-500">
                {t(`countries.hold.${scope.holdReason ?? "no_allowed_country"}`)}
              </p>
            ) : null}
          </div>
        ) : null}
        {licenseHold?.hold ? (
          <p className="text-[12.5px] font-semibold leading-snug text-red-500">
            {t("licenseHold.text")}{" "}
            <a href={licenseHold.docsHref} className="underline">
              {t("licenseHold.link")}
            </a>
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            run(() =>
              saveOffer(companyId, productId, {
                price,
                currency,
                unit,
                cashbackPercent: cashback,
                taxPercent: tax,
                onlineUrl: url,
                saleRules: rules,
                shareSalesWithOwner: shareSales,
                passVisits,
                passValidDays,
                passAppliesToProductId: passAppliesTo,
                livePlatform,
                livePlatformCustom,
                liveUrl,
                liveOpensMin,
                cancelCutoffHours: cancelCutoff,
                courseAccessDays: courseDays,
                courseDeviceLimit: courseDevices,
                cancelPolicy,
                warrantyMonths,
                warrantyTerms,
                returnDays,
                returnPolicy,
                providerCancelTerms: providerCancel,
                sellCountries: countries,
                sellChannels: channels,
              }),
            )
          }
          className="h-12 px-4 rounded-md bg-accent text-accent-foreground text-sm font-medium disabled:opacity-50"
        >
          {initial.exists ? t("save") : t("publish")}
        </button>

        {initial.exists ? (
          <>
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                run(() => setOfferStatus(companyId, productId, initial.status === "ACTIVE" ? "PAUSED" : "ACTIVE"))
              }
              className="h-12 px-4 rounded-md border border-hairline text-sm disabled:opacity-50"
            >
              {initial.status === "ACTIVE" ? t("pause") : t("resume")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => deleteOffer(companyId, productId))}
              className="h-12 px-4 rounded-md border border-hairline text-sm text-red-500 disabled:opacity-50"
            >
              {t("remove")}
            </button>
          </>
        ) : null}
      </div>

      {initial.exists && initial.status === "PAUSED" ? <p className="text-[12px] text-muted">{t("pausedNote")}</p> : null}
      {saved ? <p className="text-[13px] text-accent">{t("saved")}</p> : null}
      {error ? <p className="text-[13px] text-red-500">{t(`error.${error}`)}</p> : null}
    </div>
  );
}
