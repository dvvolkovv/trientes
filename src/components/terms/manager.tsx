"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { publishSaleTerms, saveSaleTerms } from "@/app/actions/company-terms";
import { VoiceInput } from "@/components/voice/voice-input";
import { LineIcon } from "@/components/icons/line-icon";
import {
  ADMIN_BUTTON,
  ADMIN_BUTTON_DANGER,
  ADMIN_BUTTON_SECONDARY,
  ADMIN_TILE,
  ADMIN_TILE_CHOICE,
  saveButtonClass,
} from "@/lib/admin-ui";
import { TERMS_ITEM_KEYS, TERMS_ITEMS_MAX, isSingleton, type TermsItem, type TermsItemKey } from "@/lib/terms/items";
import { suggestTermsItems } from "@/lib/terms/legal-minimum";

export type TermsDraft = {
  returnDays: number | null;
  returnPolicy: string | null;
  items: TermsItem[];
};

export type TermsHistoryRow = {
  version: number;
  language: string;
  publishedAt: string;
  publishedBy: string | null;
};

const INPUT = "w-full rounded-[12px] border border-hairline bg-card px-3 py-2";

/**
 * Конструктор правил продажи (слайс HC, ТЗ «Правила продажи»).
 *
 * Сохранение и публикация — **разные нажатия**: версия это обещание покупателю, и
 * плодить её на каждый набранный знак значит обесценить номер.
 */
export function TermsManager({
  companyId,
  draft,
  publishedVersion,
  dirty,
  activities,
  minimum,
  history,
}: {
  companyId: string;
  draft: TermsDraft;
  publishedVersion: number | null;
  dirty: boolean;
  activities: string[];
  /** Законный минимум страны: нет профиля — `null`, и на экране это сказано словами. */
  minimum: { country: string; minReturnDays: number | null; minWarrantyMonths: number | null } | null;
  history: TermsHistoryRow[];
}) {
  const t = useTranslations("cabinetTerms");
  const router = useRouter();
  const [returnDays, setReturnDays] = useState(draft.returnDays === null ? "" : String(draft.returnDays));
  const [returnPolicy, setReturnPolicy] = useState(draft.returnPolicy ?? "");
  const [items, setItems] = useState<TermsItem[]>(draft.items);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  const changed = useMemo(() => {
    const sameDays = (draft.returnDays === null ? "" : String(draft.returnDays)) === returnDays.trim();
    const samePolicy = (draft.returnPolicy ?? "").trim() === returnPolicy.trim();
    const sameItems =
      items.length === draft.items.length &&
      items.every((it, i) => {
        const o = draft.items[i];
        return !!o && o.key === it.key && (o.title ?? "") === (it.title ?? "") && o.text === it.text;
      });
    return !(sameDays && samePolicy && sameItems);
  }, [draft, returnDays, returnPolicy, items]);

  function setItem(i: number, patch: Partial<TermsItem>) {
    setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));
  }

  function addItem(key: TermsItemKey) {
    setItems((prev) => {
      if (prev.length >= TERMS_ITEMS_MAX) return prev;
      if (isSingleton(key) && prev.some((it) => it.key === key)) return prev;
      return [...prev, { key, title: key === "custom" ? "" : null, text: "" }];
    });
  }

  function takeTemplate() {
    setError(null);
    setItems((prev) => {
      const next = [...prev];
      for (const suggested of suggestTermsItems(activities)) {
        if (next.some((it) => it.key === suggested.key)) continue;
        if (next.length >= TERMS_ITEMS_MAX) break;
        next.push(suggested);
      }
      return next;
    });
    if (!returnDays.trim() && minimum?.minReturnDays) setReturnDays(String(minimum.minReturnDays));
  }

  function errorText(reason: string, extra?: { country?: string; minimum?: number }): string {
    if (reason === "return_below_minimum" || reason === "warranty_below_minimum") {
      return t(`error.${reason}`, { country: extra?.country ?? "", minimum: extra?.minimum ?? 0 });
    }
    const known = [
      "return_days_invalid",
      "return_policy_long",
      "items_invalid",
      "item_key_invalid",
      "item_text_required",
      "item_text_long",
      "item_title_required",
      "item_title_long",
      "item_duplicate",
      "items_too_many",
      "terms_empty",
      "forbidden",
      "unauth",
      "not_found",
    ];
    return known.includes(reason) ? t(`error.${reason}`) : t("error.failed");
  }

  function save() {
    setError(null);
    setSaved(false);
    start(async () => {
      const res = await saveSaleTerms(companyId, { returnDays, returnPolicy, items });
      if (!res.ok) {
        setError(errorText(res.reason, { country: res.country, minimum: res.minimum }));
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  function publish() {
    setError(null);
    setSaved(false);
    start(async () => {
      const res = await publishSaleTerms(companyId);
      if (!res.ok) {
        setError(errorText(res.reason));
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <section className={ADMIN_TILE}>
        <h2 className="text-[15px] font-semibold">{t("state.heading")}</h2>
        <p className="text-[13px] text-muted mt-1">
          {publishedVersion === null
            ? t("state.none")
            : dirty
              ? t("state.dirty", { version: publishedVersion })
              : t("state.published", { version: publishedVersion })}
        </p>
        {publishedVersion !== null ? (
          <Link
            href={`/companies/${companyId}/terms`}
            className={`${ADMIN_BUTTON_SECONDARY} mt-3 inline-flex`}
            target="_blank"
            rel="noreferrer"
          >
            <LineIcon name="doc" className="size-4" />
            {t("state.open")}
          </Link>
        ) : null}
      </section>

      <section className={ADMIN_TILE}>
        <h2 className="text-[15px] font-semibold">{t("returns.heading")}</h2>
        <p className="text-[13px] text-muted mt-1">
          {minimum
            ? minimum.minReturnDays
              ? t("returns.minimum", { country: minimum.country, days: minimum.minReturnDays })
              : t("returns.minimumNone", { country: minimum.country })
            : t("returns.noProfile")}
        </p>
        <label className="block mt-3 text-[13px] font-medium" htmlFor="terms-days">
          {t("returns.days")}
        </label>
        <input
          id="terms-days"
          inputMode="numeric"
          className={`${INPUT} mt-1`}
          value={returnDays}
          onChange={(e) => setReturnDays(e.target.value)}
          placeholder={t("returns.daysPlaceholder")}
        />
        <label className="block mt-4 text-[13px] font-medium" htmlFor="terms-policy">
          {t("returns.text")}
        </label>
        <textarea
          id="terms-policy"
          className={`${INPUT} mt-1 min-h-[120px]`}
          value={returnPolicy}
          onChange={(e) => setReturnPolicy(e.target.value)}
        />
        <div className="mt-2">
          <VoiceInput value={returnPolicy} onChange={setReturnPolicy} disabled={pending} />
        </div>
      </section>

      <section className={ADMIN_TILE}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold">{t("items.heading")}</h2>
          <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={takeTemplate} disabled={pending}>
            {t("items.template")}
          </button>
        </div>
        <p className="text-[13px] text-muted mt-1">{t("items.hint")}</p>

        <div className="mt-4 space-y-4">
          {items.map((item, i) => (
            <div key={`${item.key}-${i}`} className="rounded-[12px] border border-hairline p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-semibold">{t(`item.${item.key}`)}</span>
                <button
                  type="button"
                  className={ADMIN_BUTTON_DANGER}
                  onClick={() => setItems((prev) => prev.filter((_, idx) => idx !== i))}
                  disabled={pending}
                >
                  {t("items.remove")}
                </button>
              </div>
              {item.key === "custom" ? (
                <input
                  className={`${INPUT} mt-2`}
                  value={item.title ?? ""}
                  onChange={(e) => setItem(i, { title: e.target.value })}
                  placeholder={t("items.titlePlaceholder")}
                />
              ) : null}
              <textarea
                className={`${INPUT} mt-2 min-h-[90px]`}
                value={item.text}
                onChange={(e) => setItem(i, { text: e.target.value })}
                placeholder={t(`itemHint.${item.key}`)}
              />
              <div className="mt-2">
                <VoiceInput value={item.text} onChange={(next) => setItem(i, { text: next })} disabled={pending} />
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {TERMS_ITEM_KEYS.filter((key) => !isSingleton(key) || !items.some((it) => it.key === key)).map((key) => (
            <button
              key={key}
              type="button"
              className={ADMIN_TILE_CHOICE}
              onClick={() => addItem(key)}
              disabled={pending || items.length >= TERMS_ITEMS_MAX}
            >
              {t(`item.${key}`)}
            </button>
          ))}
        </div>
      </section>

      {error ? <p className="text-[13px] text-down">{error}</p> : null}
      {saved && !error ? <p className="text-[13px] text-muted">{t("saved")}</p> : null}

      <div className="grid gap-2 sm:grid-cols-2">
        <button type="button" className={saveButtonClass(changed)} onClick={save} disabled={pending || !changed}>
          {changed ? t("save") : t("allSaved")}
        </button>
        <button type="button" className={ADMIN_BUTTON} onClick={publish} disabled={pending || !dirty}>
          {publishedVersion === null ? t("publishFirst") : t("publishNext", { version: publishedVersion + 1 })}
        </button>
      </div>
      {!dirty && publishedVersion !== null ? <p className="text-[13px] text-muted">{t("publishNothing")}</p> : null}

      {history.length > 0 ? (
        <section className={ADMIN_TILE}>
          <h2 className="text-[15px] font-semibold">{t("history.heading")}</h2>
          <ul className="mt-2 space-y-1 text-[13px]">
            {history.map((row) => (
              <li key={row.version} className="flex flex-wrap gap-x-3 text-muted">
                <span className="num font-medium text-fg">№ {row.version}</span>
                <span className="num">{row.publishedAt}</span>
                <span>{row.language.toUpperCase()}</span>
                {row.publishedBy ? <span>{row.publishedBy}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
