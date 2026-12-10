"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ADMIN_BUTTON, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";
import { CARD_ACTION } from "@/lib/company-card-ui";
import { PRODUCT_CATEGORIES } from "@/lib/products/categories";
import { DictateButton } from "@/components/product/dictate-button";
import { ZoneField, type ZoneValue } from "@/components/specialist/zone-field";
import { MiniMediaField } from "@/components/mini/media-field";
import type { MiniFormValues } from "@/lib/mini/form-values";
import { createMini, publishMini, saveMini } from "@/app/actions/mini";
import { intlLocale } from "@/lib/locales";
import {
  MINI_DESCRIPTION_MAX,
  MINI_HANDOVER,
  MINI_TERM_DAYS,
  MINI_TITLE_MAX,
  MINI_UNITS,
  needsHomeFoodNotice,
} from "@/lib/mini/rules";

/**
 * Мастер мини-паспорта: три шага ТЗ 20.1 — «сфотографировать», «сказать или написать»,
 * «цена и получение».
 *
 * Один компонент на заведение и на правку: вторая копия тех же полей разошлась бы с
 * первой (живой прогон BX показал цену двух сборок одной витрины). В режиме правки шаги
 * те же, только строка уже есть и кнопка последнего шага называется иначе.
 *
 * Строка в базе появляется **на втором шаге**, когда у объявления есть название: строка
 * без имени не нашлась бы ни в кабинете, ни в списке, а суточный потолок она бы съела
 * (приём DK).
 */
export function MiniForm({
  locale,
  miniId,
  initial,
  published,
  assistLanguage,
}: {
  locale: string;
  miniId: string | null;
  initial: MiniFormValues;
  published: boolean;
  /** Язык диктовки и подсказки ИИ — язык кабинета человека, он же язык его слов. */
  assistLanguage: string;
}) {
  const t = useTranslations("cabinetMini");
  const tp = useTranslations("products");
  // Единицы живут в своей области (`offers.units.*`), а не внутри `products`: их читают
  // и форма предложения продавца, и эта форма — один словарь на обе.
  const tu = useTranslations("offers.units");
  const router = useRouter();
  const [values, setValues] = useState<MiniFormValues>(initial);
  const [id, setId] = useState<string | null>(miniId);
  const [step, setStep] = useState(miniId ? 1 : 0);
  const [words, setWords] = useState("");
  const [hint, setHint] = useState<{ price: number; currency: string; count: number } | null>(null);
  const [assistErr, setAssistErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [assisting, setAssisting] = useState(false);
  const [pending, start] = useTransition();

  const zone: ZoneValue = useMemo(
    () => ({
      zoneLat: values.zoneLat,
      zoneLon: values.zoneLon,
      zoneLabel: values.zoneLabel,
      radiusKm: values.radiusKm,
    }),
    [values.zoneLat, values.zoneLon, values.zoneLabel, values.radiusKm],
  );

  function patch(next: Partial<MiniFormValues>) {
    setValues((v) => ({ ...v, ...next }));
    setErr(null);
    setSaved(false);
  }

  function payload() {
    return {
      title: values.title,
      description: values.description,
      categoryKey: values.categoryKey,
      unit: values.unit,
      quantity: values.quantity,
      price: values.price,
      currency: values.currency,
      negotiable: values.negotiable,
      handover: values.handover,
      zoneLat: values.zoneLat,
      zoneLon: values.zoneLon,
      zoneLabel: values.zoneLabel,
      radiusKm: values.radiusKm,
      termDays: values.termDays,
      photos: values.photos,
      videoUrl: values.videoUrl,
      homeFoodAck: values.homeFoodAck,
    };
  }

  /** Сохранить и шагнуть дальше. Шаг не переходит, пока сервер не принял строку. */
  function saveAnd(next: number | null) {
    start(async () => {
      const res = id ? await saveMini(id, payload()) : await createMini(payload());
      if (!res.ok) {
        setErr(t(`err.${res.reason}`));
        return;
      }
      if (!id) setId(res.id);
      setSaved(true);
      if (next !== null) setStep(next);
    });
  }

  function askAssist() {
    setAssistErr(null);
    setAssisting(true);
    void (async () => {
      try {
        const res = await fetch("/api/mini/assist", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            words,
            photos: values.photos,
            categoryKey: values.categoryKey,
            unit: values.unit,
            lat: values.zoneLat,
            lon: values.zoneLon,
          }),
        });
        const json = (await res.json().catch(() => null)) as
          | {
              draft?: { title: string; description: string; categoryKey: string; unit: string };
              hint?: { price: number; currency: string; count: number } | null;
              error?: string;
            }
          | null;
        if (json?.hint) setHint(json.hint);
        if (!json || json.error) {
          setAssistErr(t(`assist.err.${json?.error ?? "upstream"}`));
          return;
        }
        // Ответ модели падает в поля, где человек его правит: автор объявления — он
        // (§ 2.4 спеки). Пустые куски своего не затирают.
        patch({
          title: json.draft?.title || values.title,
          description: json.draft?.description || values.description,
          categoryKey: json.draft?.categoryKey || values.categoryKey,
          unit: json.draft?.unit || values.unit,
        });
      } catch {
        setAssistErr(t("assist.err.upstream"));
      } finally {
        setAssisting(false);
      }
    })();
  }

  function publish() {
    start(async () => {
      const saveRes = id ? await saveMini(id, payload()) : await createMini(payload());
      if (!saveRes.ok) {
        setErr(t(`err.${saveRes.reason}`));
        return;
      }
      const targetId = saveRes.id;
      if (!id) setId(targetId);
      const res = await publishMini(targetId);
      if (!res.ok) {
        setErr(t(`err.${res.reason}`));
        return;
      }
      router.push(`/${locale}/mini/${targetId}`);
    });
  }

  const steps = [t("step.photos"), t("step.words"), t("step.price")];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {steps.map((label, i) => (
          <button
            key={label}
            type="button"
            onClick={() => setStep(i)}
            aria-pressed={step === i}
            className={`rounded-full border px-3 py-2 text-[12.5px] font-semibold ${
              step === i ? "border-accent text-foreground" : "border-hairline text-muted"
            }`}
          >
            {i + 1}. {label}
          </button>
        ))}
      </div>

      {step === 0 && (
        <section className="space-y-3 rounded-[18px] border border-hairline bg-card p-4">
          <h2 className="text-[16px] font-bold">{t("step.photos")}</h2>
          <MiniMediaField
            miniId={id}
            photos={values.photos}
            videoUrl={values.videoUrl}
            onChange={(p) => patch(p)}
          />
          <button type="button" className={ADMIN_BUTTON} onClick={() => setStep(1)}>
            {t("next")}
          </button>
        </section>
      )}

      {step === 1 && (
        <section className="space-y-4 rounded-[18px] border border-hairline bg-card p-4">
          <h2 className="text-[16px] font-bold">{t("step.words")}</h2>
          <label className="block">
            <span className="mb-1 block text-[12px] uppercase tracking-[0.14em] text-muted">
              {t("field.words")}
            </span>
            <textarea
              value={words}
              rows={3}
              onChange={(e) => setWords(e.target.value)}
              placeholder={t("field.wordsPlaceholder")}
              className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <DictateButton language={assistLanguage} value={words} onChange={setWords} />
            <button
              type="button"
              disabled={assisting || !words.trim()}
              onClick={askAssist}
              className={CARD_ACTION}
            >
              {assisting ? t("assist.working") : t("assist.ask")}
            </button>
          </div>
          {assistErr && <p className="text-[12.5px] font-semibold text-down">{assistErr}</p>}
          <p className="text-[12px] text-muted">{t("assist.hint")}</p>

          <label className="block">
            <span className="mb-1 block text-[12px] uppercase tracking-[0.14em] text-muted">
              {t("field.title")}
            </span>
            <input
              value={values.title}
              maxLength={MINI_TITLE_MAX}
              onChange={(e) => patch({ title: e.target.value })}
              className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-[12px] uppercase tracking-[0.14em] text-muted">
              {t("field.description")}
            </span>
            <textarea
              value={values.description}
              rows={5}
              maxLength={MINI_DESCRIPTION_MAX}
              onChange={(e) => patch({ description: e.target.value })}
              className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
            />
          </label>
          <DictateButton
            language={assistLanguage}
            value={values.description}
            onChange={(next) => patch({ description: next })}
          />

          <div>
            <span className="mb-2 block text-[12px] uppercase tracking-[0.14em] text-muted">
              {t("field.category")}
            </span>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
              {PRODUCT_CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => patch({ categoryKey: c })}
                  aria-pressed={values.categoryKey === c}
                  className={`${ADMIN_TILE_CHOICE} ${values.categoryKey === c ? "border-accent" : ""} text-start`}
                >
                  <span className="min-w-0 break-words font-medium leading-snug">
                    {tp(`category.${c}`)}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {err && <p className="w-full text-[12.5px] font-semibold text-down">{err}</p>}
            <button
              type="button"
              disabled={pending}
              className={ADMIN_BUTTON}
              onClick={() => saveAnd(2)}
            >
              {t("saveNext")}
            </button>
          </div>
          {saved && <p className="text-[12.5px] font-semibold text-up">{t("savedDraft")}</p>}
        </section>
      )}

      {step === 2 && (
        <section className="space-y-4 rounded-[18px] border border-hairline bg-card p-4">
          <h2 className="text-[16px] font-bold">{t("step.price")}</h2>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[12px] uppercase tracking-[0.14em] text-muted">
                {t("field.price")}
              </span>
              <input
                value={values.price}
                inputMode="decimal"
                disabled={values.negotiable}
                onChange={(e) => patch({ price: e.target.value })}
                className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[12px] uppercase tracking-[0.14em] text-muted">
                {t("field.quantity")}
              </span>
              <input
                value={values.quantity}
                inputMode="decimal"
                onChange={(e) => patch({ quantity: e.target.value })}
                className="w-full rounded-[14px] border border-hairline bg-bg-tint px-3 py-2 text-base"
              />
            </label>
          </div>

          <label className="flex items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={values.negotiable}
              onChange={(e) => patch({ negotiable: e.target.checked })}
            />
            {t("field.negotiable")}
          </label>

          {hint && (
            <p className="text-[12.5px] text-muted">
              {t("assist.priceHint", {
                price: hint.price.toLocaleString(intlLocale(locale), { maximumFractionDigits: 2 }),
                currency: hint.currency,
                count: hint.count,
              })}
            </p>
          )}

          <div>
            <span className="mb-2 block text-[12px] uppercase tracking-[0.14em] text-muted">
              {t("field.unit")}
            </span>
            <div className="flex flex-wrap gap-2">
              {MINI_UNITS.map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => patch({ unit: u })}
                  aria-pressed={values.unit === u}
                  className={`h-11 rounded-full border px-4 text-[13px] font-semibold ${
                    values.unit === u ? "border-accent" : "border-hairline text-muted"
                  }`}
                >
                  {tu(u)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-2 block text-[12px] uppercase tracking-[0.14em] text-muted">
              {t("field.handover")}
            </span>
            <div className="flex flex-wrap gap-2">
              {MINI_HANDOVER.map((h) => {
                const on = values.handover.includes(h);
                return (
                  <button
                    key={h}
                    type="button"
                    onClick={() =>
                      patch({
                        handover: on
                          ? values.handover.filter((x) => x !== h)
                          : [...values.handover, h],
                      })
                    }
                    aria-pressed={on}
                    className={`h-11 rounded-full border px-4 text-[13px] font-semibold ${
                      on ? "border-accent" : "border-hairline text-muted"
                    }`}
                  >
                    {t(`handover.${h}`)}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="mb-2 block text-[12px] uppercase tracking-[0.14em] text-muted">
              {t("field.zone")}
            </span>
            <ZoneField ns="cabinetMini.zone" value={zone} onChange={(p) => patch(p)} />
          </div>

          <div>
            <span className="mb-2 block text-[12px] uppercase tracking-[0.14em] text-muted">
              {t("field.term")}
            </span>
            <div className="flex flex-wrap gap-2">
              {MINI_TERM_DAYS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => patch({ termDays: d })}
                  aria-pressed={values.termDays === d}
                  className={`h-11 rounded-full border px-4 text-[13px] font-semibold ${
                    values.termDays === d ? "border-accent" : "border-hairline text-muted"
                  }`}
                >
                  {t("term.days", { days: d })}
                </button>
              ))}
            </div>
          </div>

          {needsHomeFoodNotice(values.categoryKey) && (
            <div className="space-y-2 rounded-[14px] border border-hairline bg-bg-tint p-3">
              <p className="text-[12.5px] text-muted">{t("homeFood.notice")}</p>
              <label className="flex items-center gap-2 text-[13px] font-semibold">
                <input
                  type="checkbox"
                  checked={values.homeFoodAck}
                  onChange={(e) => patch({ homeFoodAck: e.target.checked })}
                />
                {t("homeFood.ack")}
              </label>
            </div>
          )}

          {err && <p className="text-[12.5px] font-semibold text-down">{err}</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            <button type="button" disabled={pending} className={ADMIN_BUTTON} onClick={publish}>
              {published ? t("republish") : t("publish")}
            </button>
            <button
              type="button"
              disabled={pending}
              className={CARD_ACTION}
              onClick={() => saveAnd(null)}
            >
              {t("saveDraft")}
            </button>
          </div>
          {saved && <p className="text-[12.5px] font-semibold text-up">{t("savedDraft")}</p>}
          <p className="text-[12px] text-muted">{t("publishHint")}</p>
        </section>
      )}
    </div>
  );
}
