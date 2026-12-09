"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { savePolicyTemplate } from "@/app/actions/policies";
import { PRODUCT_CATEGORIES } from "@/lib/products/categories";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";
import { PRICE_MODES } from "@/lib/products/price-modes";
import { STOCK_VISIBILITIES } from "@/lib/products/stock-visibility";
import { SELLER_ACCESS_MODES, type PolicySettings } from "@/lib/policies/settings";
import { SUPPORTED_LOCALES } from "@/lib/locales";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";
import { CountryPicker } from "@/components/common/country-picker";

export type PolicyFormRow = {
  id: string | null;
  name: string;
  settings: PolicySettings;
  isDefault: boolean;
  categories: string[];
};

const str = (v: number | undefined) => (v === undefined ? "" : String(v));

/**
 * Форма шаблона политик (слайс ES, ТЗ WPP 19.2).
 *
 * Поля — те же, что человек видит в своих разделах (доступ продавцов, режим цены,
 * гарантия, возврат, экспортный блок): политика их **заполняет**, а не заводит рядом
 * вторые. Пустое поле значит «политика об этом молчит», а не ноль, — и так написано
 * рядом с формой (прецеденты BD и DJ).
 */
export function PolicyTemplateForm({ companyId, row, onDone }: { companyId: string; row: PolicyFormRow; onDone?: () => void }) {
  const t = useTranslations("cabinetPolicies");
  const ta = useTranslations("cabinetProducts.access.mode");
  const to = useTranslations("offers.mode");
  const tst = useTranslations("offers.stock");
  const tc = useTranslations("products.category");
  const router = useRouter();
  const [name, setName] = useState(row.name);
  const [s, setS] = useState<Record<string, string>>({
    sellerAccess: row.settings.sellerAccess ?? "",
    priceMode: row.settings.priceMode ?? "",
    currency: row.settings.currency ?? "",
    negotiateReplyHours: str(row.settings.negotiateReplyHours),
    cashbackPercent: str(row.settings.cashbackPercent),
    cashbackMin: str(row.settings.cashbackMin),
    cashbackMax: str(row.settings.cashbackMax),
    returnDays: str(row.settings.returnDays),
    returnPolicy: row.settings.returnPolicy ?? "",
    warrantyMonths: str(row.settings.warrantyMonths),
    warrantyTerms: row.settings.warrantyTerms ?? "",
    cancelCutoffHours: str(row.settings.cancelCutoffHours),
    language: row.settings.language ?? "",
    exportClass: row.settings.exportClass ?? "",
    exportCodes: row.settings.exportCodes ?? "",
    exportMinAge: str(row.settings.exportMinAge),
    stockVisibility: row.settings.stockVisibility ?? "",
    stockLowQty: str(row.settings.stockLowQty),
  });
  const [cashbackForbidden, setCashbackForbidden] = useState(row.settings.cashbackAllowed === false);
  const [flags, setFlags] = useState({
    license: row.settings.exportRequiresLicense === true,
    kyc: row.settings.exportRequiresKyc === true,
    endUse: row.settings.exportRequiresEndUse === true,
  });
  const [banned, setBanned] = useState<string[]>(row.settings.exportBannedCountries ?? []);
  const [review, setReview] = useState<string[]>(row.settings.exportReviewCountries ?? []);
  const [isDefault, setIsDefault] = useState(row.isDefault);
  const [cats, setCats] = useState<string[]>(row.categories);
  const [error, setError] = useState<string | null>(null);
  const [errorName, setErrorName] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base";
  const short = "w-28 bg-card border border-hairline rounded-md px-3 py-2 text-base num";
  const set = (key: string, value: string) => setS((prev) => ({ ...prev, [key]: value }));
  const toggle = (list: string[], key: string) =>
    list.includes(key) ? list.filter((k) => k !== key) : [...list, key];

  function save() {
    setError(null);
    setErrorName(null);
    start(async () => {
      const r = await savePolicyTemplate({
        companyId,
        id: row.id,
        name,
        isDefault,
        categories: cats,
        settings: {
          ...s,
          cashbackAllowed: cashbackForbidden ? false : undefined,
          exportBannedCountries: banned,
          exportReviewCountries: review,
          exportRequiresLicense: flags.license,
          exportRequiresKyc: flags.kyc,
          exportRequiresEndUse: flags.endUse,
        },
      });
      if (r.ok) {
        router.refresh();
        onDone?.();
        return;
      }
      setError(r.reason);
      if ("name" in r && typeof r.name === "string") setErrorName(r.name);
    });
  }

  const tiles = (
    options: readonly string[],
    value: string,
    onPick: (v: string) => void,
    label: (v: string) => string,
  ) => (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      <button
        type="button"
        onClick={() => onPick("")}
        aria-pressed={value === ""}
        className={`${ADMIN_TILE_CHOICE} ${value === "" ? "border-accent" : ""}`}
      >
        <span className="text-[13px]">{t("notSet")}</span>
      </button>
      {options.map((opt) => (
        <button
          key={opt}
          type="button"
          onClick={() => onPick(opt)}
          aria-pressed={value === opt}
          className={`${ADMIN_TILE_CHOICE} ${value === opt ? "border-accent" : ""}`}
        >
          <span className="text-[13px]">{label(opt)}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <label className="mb-1 block text-[12px] text-muted">{t("form.name")}</label>
        <input value={name} onChange={(e) => setName(e.target.value)} className={field} maxLength={60} />
      </div>

      <section className="space-y-2">
        <h3 className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("form.accessHeading")}</h3>
        {tiles(SELLER_ACCESS_MODES, s.sellerAccess, (v) => set("sellerAccess", v), (v) => ta(`${v}.label`))}
      </section>

      <section className="space-y-2">
        <h3 className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("form.priceHeading")}</h3>
        {tiles(PRICE_MODES, s.priceMode, (v) => set("priceMode", v), (v) => to(`${v}.name`))}
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-[12px] text-muted">{t("form.currency")}</label>
            <select value={s.currency} onChange={(e) => set("currency", e.target.value)} className={short}>
              <option value="">{t("notSet")}</option>
              {OFFER_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[12px] text-muted">{t("form.replyHours")}</label>
            <input
              value={s.negotiateReplyHours}
              onChange={(e) => set("negotiateReplyHours", e.target.value)}
              className={short}
              inputMode="numeric"
            />
          </div>
        </div>
      </section>

      {/* Видимость остатка (ТЗ WPP раздел 7, слайс EX) — умолчание для новых предложений.
          Предела тут нет: сколько своего товара раскрывать покупателю — дело продавца. */}
      <section className="space-y-2">
        <h3 className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("form.stockHeading")}</h3>
        {tiles(STOCK_VISIBILITIES, s.stockVisibility, (v) => set("stockVisibility", v), (v) => tst(`${v}.name`))}
        <div>
          <label className="mb-1 block text-[12px] text-muted">{t("form.stockLow")}</label>
          <input
            value={s.stockLowQty}
            onChange={(e) => set("stockLowQty", e.target.value)}
            className={short}
            inputMode="decimal"
          />
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("form.cashbackHeading")}</h3>
        <p className="text-[12px] text-muted">{t("form.cashbackHint")}</p>
        <label className="flex items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={cashbackForbidden}
            onChange={(e) => setCashbackForbidden(e.target.checked)}
            className="h-5 w-5"
          />
          {t("form.cashbackForbidden")}
        </label>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-[12px] text-muted">{t("form.cashbackDefault")}</label>
            <input
              value={s.cashbackPercent}
              onChange={(e) => set("cashbackPercent", e.target.value)}
              className={short}
              inputMode="decimal"
              disabled={cashbackForbidden}
            />
          </div>
          <div>
            <label className="mb-1 block text-[12px] text-muted">{t("form.cashbackMin")}</label>
            <input
              value={s.cashbackMin}
              onChange={(e) => set("cashbackMin", e.target.value)}
              className={short}
              inputMode="decimal"
              disabled={cashbackForbidden}
            />
          </div>
          <div>
            <label className="mb-1 block text-[12px] text-muted">{t("form.cashbackMax")}</label>
            <input
              value={s.cashbackMax}
              onChange={(e) => set("cashbackMax", e.target.value)}
              className={short}
              inputMode="decimal"
              disabled={cashbackForbidden}
            />
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("form.termsHeading")}</h3>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="mb-1 block text-[12px] text-muted">{t("form.returnDays")}</label>
            <input value={s.returnDays} onChange={(e) => set("returnDays", e.target.value)} className={short} inputMode="numeric" />
          </div>
          <div>
            <label className="mb-1 block text-[12px] text-muted">{t("form.warrantyMonths")}</label>
            <input
              value={s.warrantyMonths}
              onChange={(e) => set("warrantyMonths", e.target.value)}
              className={short}
              inputMode="numeric"
            />
          </div>
          <div>
            <label className="mb-1 block text-[12px] text-muted">{t("form.cancelCutoff")}</label>
            <input
              value={s.cancelCutoffHours}
              onChange={(e) => set("cancelCutoffHours", e.target.value)}
              className={short}
              inputMode="numeric"
            />
          </div>
        </div>
        <div>
          <label className="mb-1 block text-[12px] text-muted">{t("form.returnPolicy")}</label>
          <textarea
            value={s.returnPolicy}
            onChange={(e) => set("returnPolicy", e.target.value)}
            rows={2}
            className={field}
          />
        </div>
        <div>
          <label className="mb-1 block text-[12px] text-muted">{t("form.warrantyTerms")}</label>
          <textarea
            value={s.warrantyTerms}
            onChange={(e) => set("warrantyTerms", e.target.value)}
            rows={2}
            className={field}
          />
        </div>
        <div>
          <label className="mb-1 block text-[12px] text-muted">{t("form.language")}</label>
          <select value={s.language} onChange={(e) => set("language", e.target.value)} className={short}>
            <option value="">{t("notSet")}</option>
            {SUPPORTED_LOCALES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("form.exportHeading")}</h3>
        {tiles(["NORMAL", "DUAL_USE"], s.exportClass, (v) => set("exportClass", v), (v) => t(`form.exportClass.${v}`))}
        <div>
          <label className="mb-1 block text-[12px] text-muted">{t("form.exportCodes")}</label>
          <input value={s.exportCodes} onChange={(e) => set("exportCodes", e.target.value)} className={field} />
        </div>
        <CountryPicker
          value={banned}
          onChange={setBanned}
          label={t("form.exportBanned")}
          searchPlaceholder={t("form.countrySearch")}
          hideEmbargoed
        />
        <CountryPicker
          value={review}
          onChange={setReview}
          label={t("form.exportReview")}
          searchPlaceholder={t("form.countrySearch")}
          hideEmbargoed
        />
        <div className="space-y-1">
          {(["license", "kyc", "endUse"] as const).map((key) => (
            <label key={key} className="flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={flags[key]}
                onChange={(e) => setFlags((prev) => ({ ...prev, [key]: e.target.checked }))}
                className="h-5 w-5"
              />
              {t(`form.export.${key}`)}
            </label>
          ))}
        </div>
        <div>
          <label className="mb-1 block text-[12px] text-muted">{t("form.minAge")}</label>
          <input value={s.exportMinAge} onChange={(e) => set("exportMinAge", e.target.value)} className={short} inputMode="numeric" />
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="text-[12px] uppercase tracking-[0.14em] text-muted">{t("form.assignHeading")}</h3>
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} className="h-5 w-5" />
          {t("form.isDefault")}
        </label>
        <p className="text-[12px] text-muted">{t("form.categoriesHint")}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {PRODUCT_CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCats((prev) => toggle(prev, c))}
              aria-pressed={cats.includes(c)}
              className={`${ADMIN_TILE_CHOICE} ${cats.includes(c) ? "border-accent" : ""}`}
            >
              <span className="text-[13px]">{tc(c)}</span>
            </button>
          ))}
        </div>
      </section>

      {error ? (
        <p className="text-[13px] text-danger">
          {t(`error.${error}`, { name: errorName ?? "" })}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={save} disabled={pending} className={ADMIN_BUTTON}>
          {pending ? t("form.saving") : t("form.save")}
        </button>
        {onDone ? (
          <button type="button" onClick={onDone} className={ADMIN_BUTTON_SECONDARY}>
            {t("form.cancel")}
          </button>
        ) : null}
      </div>
    </div>
  );
}
