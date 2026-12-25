"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { createProduct, publishPreflight, updateProduct } from "@/app/actions/products";
import { saveOffer } from "@/app/actions/offers";
import { createClassSlots } from "@/app/actions/classes";
import { AttributesSection, NameSection, PhotosSection, RubricSection, TextSection, useProductMedia } from "@/components/product/sections";
import { MediaRightsConsent } from "@/components/media/rights-consent";
import { PublishPanel, type SimilarRow } from "@/components/product/publish-panel";
import { DictateButton } from "@/components/product/dictate-button";
import { LineIcon } from "@/components/icons/line-icon";
import type { LineIconName } from "@/lib/ui/line-icons";
import type { OfferInitial } from "@/components/offers/offer-form";
import type { StoredAiCheck } from "@/components/product/ai-check";
import { emptyProduct, productPayload, type ProductFormValues } from "@/lib/products/form-values";
import { findRubricById, rubricFields, rubricName, type RubricNode } from "@/lib/rubrics/tree";
import { OFFER_CURRENCIES } from "@/lib/products/offers-rules";
import { WEEKDAY_KEYS, type WeekdayKey } from "@/lib/classes/rules";
import {
  MAX_BLOCKS,
  blockMinutes,
  blockProblem,
  blockTemplate,
  dayRuns,
  overlappingDays,
  plannedCount,
  type TimeBlock,
  type WeekRow,
} from "@/lib/classes/time-blocks";
import {
  ADMIN_BUTTON,
  ADMIN_BUTTON_QUIET,
  ADMIN_BUTTON_SECONDARY,
  ADMIN_PILL,
  ADMIN_TILE_CHOICE,
  ADMIN_TOGGLE_OFF,
  ADMIN_TOGGLE_ON,
  adminChoiceLook,
} from "@/lib/admin-ui";
import { INPUT, LABEL } from "@/components/product/form-ui";

/**
 * Экран создания занятия раздел за разделом (слайс IY, вариант A прототипа 25.12.2026).
 *
 * Одна страница. Открыт ровно один раздел; заполнили — он сворачивается в строку-итог,
 * и сам открывается следующий. Раздел дальше первого незаполненного заперт: путь
 * последовательный, как просил владелец, а вернуться к пройденному можно всегда.
 *
 * Своих правил здесь нет: поля — те же куски, что у паспорта (`sections.tsx`), запись —
 * те же действия (`createProduct`, `saveOffer`, `createClassSlots`, публикация DH).
 * Цена стоит **перед** временем занятий: занятие принадлежит предложению (DI), и ставить
 * слоты без цены было бы некуда.
 */

export type ComposerPoint = { id: string; name: string; city: string | null; hours: string | null };
export type ComposerMember = { userId: string; label: string };

type SectionKey = "what" | "look" | "details" | "price" | "when" | "pay" | "publish";
const SECTIONS: { key: SectionKey; icon: LineIconName }[] = [
  { key: "what", icon: "book" },
  { key: "look", icon: "camera" },
  { key: "details", icon: "list" },
  { key: "price", icon: "tag" },
  { key: "when", icon: "cal" },
  { key: "pay", icon: "card" },
  { key: "publish", icon: "eye" },
];

const CUTOFFS = ["2", "12", "24"] as const;

export function ServiceComposer({
  companyId,
  locale,
  rubricTree,
  points,
  members,
  pay,
  isOwner,
  draft,
  offerBase,
  payAtEntry: payAtEntryInitial,
  futureSlots,
  week,
  imageAi,
}: {
  companyId: string;
  locale: string;
  rubricTree: RubricNode[];
  points: ComposerPoint[];
  members: ComposerMember[];
  /** Приём платежей предприятия (CP): живой и в какой единице. */
  pay: { live: boolean; unit: string | null };
  isOwner: boolean;
  draft: { id: string; slug: string; published: boolean; values: ProductFormValues } | null;
  /** Начальные значения предложения: уже заведённого или умолчания (`emptyOfferInitial`). */
  offerBase: OfferInitial;
  payAtEntry: boolean;
  /** Будущие занятия этого предложения и неделя одной строкой — по живым слотам. */
  futureSlots: number;
  week: WeekRow[];
  imageAi: { remaining: number } | null;
}) {
  const t = useTranslations("serviceComposer");
  const tw = useTranslations("cabinetClasses");
  const tb = useTranslations("classes");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [v, setV] = useState<ProductFormValues>(() => draft?.values ?? { ...emptyProduct(locale), kind: "CLASS" });
  const set = <K extends keyof ProductFormValues>(key: K, value: ProductFormValues[K]) =>
    setV((prev) => ({ ...prev, [key]: value }));
  const { upload, uploadPhotos, uploading, rights, setRights, mediaError } = useProductMedia(companyId, v, set);
  const [passport, setPassport] = useState(draft ? { id: draft.id, slug: draft.slug } : null);
  const [published, setPublished] = useState(Boolean(draft?.published));
  // Подробности обязательных полей не имеют: раздел пройден, когда его подтвердили, когда
  // поля заполнены или когда путь уже ушёл дальше (цена заведена).
  const [detailsDone, setDetailsDone] = useState(
    Boolean(draft && (draft.values.attributes.length > 0 || offerBase.exists)),
  );

  // Цена: своё короткое поле поверх того же набора, что пишет форма цены (`saveOffer`).
  const [price, setPrice] = useState(offerBase.price);
  const [currency, setCurrency] = useState(offerBase.currency);
  const [cutoff, setCutoff] = useState(offerBase.cancelCutoffHours);
  const [offerSaved, setOfferSaved] = useState(offerBase.exists);

  // Время занятий блоками.
  const [blocks, setBlocks] = useState<TimeBlock[]>([]);
  const [hall, setHall] = useState<string | null>(points[0]?.id ?? null);
  const [weeks, setWeeks] = useState("4");
  const [teacher, setTeacher] = useState<string | null>(null);

  // Оплата.
  const [cash, setCash] = useState(payAtEntryInitial);
  const [payDone, setPayDone] = useState(offerBase.exists);

  // Публикация.
  const [preflight, setPreflight] = useState<{
    ready: boolean;
    missing: string[];
    similar: SimilarRow[];
    canSign: boolean;
    slug: string;
    ai: StoredAiCheck | null;
  } | null>(null);

  const rubric = findRubricById(rubricTree, v.rubricId);
  const rFields = rubric ? rubricFields(rubric) : [];
  // Будущие занятия считает сервер (`router.refresh` после записи): своя прибавка поверх
  // свежих данных посчитала бы новую серию дважды (поймано живым прогоном IY).
  const slotsNow = futureSlots;
  const onlineOk = pay.live && pay.unit !== null && pay.unit.toUpperCase() === currency.toUpperCase();

  const done: Record<SectionKey, boolean> = {
    what: Boolean(v.rubricId),
    look: Boolean(passport) && v.name.trim().length > 1 && v.photos.length > 0,
    details: detailsDone,
    price: offerSaved,
    when: slotsNow > 0,
    pay: payDone && (cash || onlineOk),
    publish: published,
  };
  const firstTodo = SECTIONS.findIndex((s) => !done[s.key]);
  const [open, setOpen] = useState<number>(firstTodo < 0 ? -1 : firstTodo);
  const unlockedUpTo = firstTodo < 0 ? SECTIONS.length - 1 : firstTodo;

  const dayLabel = (d: WeekdayKey) => tw(`weekday.${d}`);
  const runsLabel = (runs: [WeekdayKey, WeekdayKey][]) =>
    runs.map(([a, z]) => (a === z ? dayLabel(a) : `${dayLabel(a)}–${dayLabel(z)}`)).join(", ");

  function advance(from: number) {
    setError(null);
    // Следующим открывается первый незаполненный после этого; всё заполнено — ничего.
    const next = SECTIONS.findIndex((s, i) => i > from && !doneAfter(s.key));
    setOpen(next);
  }
  // `done` выше считан до записи; после удачной записи раздел уже пройден.
  let justDone: SectionKey | null = null;
  const doneAfter = (k: SectionKey) => done[k] || k === justDone;

  // ——— записи разделов ———
  function savePassport(i: number) {
    setError(null);
    start(async () => {
      const payload = productPayload({ ...v, kind: "CLASS" });
      const r = passport ? await updateProduct(companyId, passport.id, payload) : await createProduct(companyId, payload, null);
      if (!r.ok) {
        setError(r.reason);
        return;
      }
      if ("id" in r && "slug" in r) {
        const created = { id: r.id as string, slug: r.slug as string };
        setPassport(created);
        setV((p) => ({ ...p, id: created.id }));
        // Адрес возврата: перезагрузка страницы не теряет черновик (приём `?draft=` DK).
        window.history.replaceState(null, "", `?draft=${created.id}`);
      }
      if (SECTIONS[i].key === "details") {
        setDetailsDone(true);
        justDone = "details";
      } else justDone = SECTIONS[i].key;
      advance(i);
    });
  }

  function offerInput(withCash: boolean) {
    const { status: _s, exists: _e, ...base } = offerBase;
    void _s;
    void _e;
    return {
      ...base,
      price,
      currency,
      unit: base.unit || "place",
      cancelCutoffHours: cutoff,
      sellChannels: base.sellChannels.length > 0 ? base.sellChannels : ["OFFLINE"],
      payAtEntry: withCash,
    };
  }

  function savePrice(i: number) {
    if (!passport) return;
    setError(null);
    start(async () => {
      const r = await saveOffer(companyId, passport.id, offerInput(cash));
      if (!r.ok) {
        setError(r.reason);
        return;
      }
      setOfferSaved(true);
      justDone = "price";
      advance(i);
    });
  }

  function saveBlocks(i: number) {
    if (!passport) return;
    setError(null);
    const bad = blocks.map(blockProblem).find(Boolean);
    if (blocks.length === 0) return setError("blocks_empty");
    if (bad) return setError(`block.${bad}`);
    if (overlappingDays(blocks).length > 0) return setError("blocks_overlap");
    if (!hall) return setError("place_invalid");
    start(async () => {
      const today = new Date().toISOString().slice(0, 10);
      for (const b of blocks) {
        // Один блок — одна серия тем же действием, что серии DI: второго способа ставить
        // занятия не заводим (правило BI).
        const r = await createClassSlots({
          companyId,
          productId: passport.id,
          startDay: today,
          time: b.from,
          durationMin: blockMinutes(b)!,
          capacity: Number(b.seats),
          weekdays: b.days,
          weeks: Number(weeks),
          pointId: hall,
          online: false,
          timezone: null,
          instructorUserId: teacher,
          note: null,
        });
        if (!r.ok) {
          setError(`slots.${r.reason}`);
          router.refresh();
          return;
        }
      }
      setBlocks([]);
      router.refresh();
      justDone = "when";
      advance(i);
    });
  }

  function savePay(i: number) {
    if (!passport) return;
    setError(null);
    if (!cash && !onlineOk) return setError("pay_none");
    start(async () => {
      const r = await saveOffer(companyId, passport.id, offerInput(cash));
      if (!r.ok) {
        setError(r.reason);
        return;
      }
      setPayDone(true);
      justDone = "pay";
      advance(i);
      if (passport) void loadPreflight(passport.id);
    });
  }

  async function loadPreflight(id: string) {
    const r = await publishPreflight(companyId, id, locale);
    if (!r.ok) {
      setError(r.reason);
      return;
    }
    if (r.published) setPublished(true);
    setPreflight({
      ready: r.ready,
      missing: [...r.missing],
      similar: [...r.similar],
      canSign: r.canSign,
      slug: r.slug,
      ai: r.ai,
    });
  }

  // ——— итоги разделов одной строкой ———
  const summary: Record<SectionKey, string> = {
    what: rubric ? rubricPath(rubricTree, v.rubricId, locale) : t("what.hint"),
    look: v.name ? t("look.summary", { name: v.name, photos: v.photos.length }) : t("look.hint"),
    details: v.attributes.filter((a) => a.value.trim()).length > 0
      ? t("details.summary", { count: v.attributes.filter((a) => a.value.trim()).length })
      : t("details.hint"),
    price: offerSaved
      ? t("price.summary", { price: `${price} ${currency}`, hours: cutoff || "—" })
      : t("price.hint"),
    when: slotsNow > 0 ? t("when.summary", { count: slotsNow, week: weekLine(week, runsLabel) || "—" }) : t("when.hint"),
    pay: [onlineOk ? t("pay.onlineShort") : null, cash ? t("pay.cashShort") : null].filter(Boolean).join(" + ") || t("pay.hint"),
    publish: published ? t("publish.done") : t("publish.hint"),
  };

  const buttons = useMemo(
    () =>
      [
        onlineOk ? { primary: true, label: tb("book.payOnline", { price: price ? `${price} ${currency}` : "" }) } : null,
        cash
          ? { primary: !onlineOk, label: onlineOk ? tb("book.payCash") : tb("book.action") }
          : null,
      ].filter((x): x is { primary: boolean; label: string } => Boolean(x)),
    [onlineOk, cash, price, currency, tb],
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-3">
        <Path done={done} onlineOk={onlineOk} />
        {SECTIONS.map((s, i) => {
          const isOpen = open === i;
          // Заперт только незаполненный раздел дальше первого незаполненного: к пройденному
          // вернуться можно всегда (поймано живым прогоном IY).
          const locked = i > unlockedUpTo && !done[s.key];
          const ok = done[s.key];
          return (
            <section
              key={s.key}
              className={`rounded-[18px] border bg-card ${isOpen ? "border-accent/50" : "border-hairline"} ${locked ? "opacity-55" : ""}`}
            >
              <button
                type="button"
                className="flex min-h-16 w-full items-center gap-3 p-4 text-start"
                disabled={locked}
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? -1 : i)}
              >
                <span
                  className={`num flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-[13px] font-bold ${
                    ok && !isOpen ? "border-emerald-500 bg-emerald-500 text-black" : isOpen ? "border-accent text-accent" : "border-hairline"
                  }`}
                  aria-hidden
                >
                  {ok && !isOpen ? "✓" : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold">{t(`${s.key}.title`)}</span>
                  <span className={`block truncate text-[12.5px] ${ok ? "text-muted-strong" : "text-muted"}`}>
                    {locked ? t("locked", { n: unlockedUpTo + 1 }) : summary[s.key]}
                  </span>
                </span>
                {ok && !isOpen ? <span className="shrink-0 text-[12.5px] font-semibold text-accent">{t("edit")}</span> : null}
              </button>
              {isOpen ? (
                <div className="space-y-4 border-t border-hairline px-4 pb-4 pt-4">
                  {s.key === "what" ? (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <span className={`${ADMIN_TILE_CHOICE} ${adminChoiceLook(null, true).className}`}>
                          <LineIcon name="people" />
                          <span className="text-[14px] font-semibold">{t("what.kindClass")}</span>
                          <span className="text-[12px] text-muted">{t("what.kindClassHint")}</span>
                        </span>
                        <Link href={`/${locale}/cabinet/companies/${companyId}/products/new`} className={`${ADMIN_TILE_CHOICE} ${adminChoiceLook(null, false).className}`}>
                          <LineIcon name="voucher" />
                          <span className="text-[14px] font-semibold">{t("what.kindOther")}</span>
                          <span className="text-[12px] text-muted">{t("what.kindOtherHint")}</span>
                        </Link>
                      </div>
                      <RubricSection v={v} set={set} tree={rubricTree} locale={locale} compact />
                      <p className="text-[12.5px] text-muted">{t("what.noOwnQuestion")}</p>
                      <Next pending={pending} disabled={!v.rubricId} hint={!v.rubricId ? t("what.needRubric") : null} onClick={() => advance(i)} label={t("next")} />
                    </>
                  ) : null}

                  {s.key === "look" ? (
                    <>
                      <MediaRightsConsent checked={rights} onChange={setRights} disabled={uploading} />
                      <PhotosSection
                        v={v}
                        set={set}
                        upload={upload}
                        uploadPhotos={uploadPhotos}
                        rights={rights}
                        imageAi={imageAi && passport ? { companyId, productId: passport.id, remaining: imageAi.remaining } : null}
                      />
                      {mediaError ? <p className="text-[12.5px] text-down">{mediaError}</p> : null}
                      <NameSection v={v} set={set} />
                      <TextSection v={v} set={set} field="description" rows={5} />
                      <DictateButton
                        language={v.language || locale}
                        value={v.description}
                        onChange={(next) => set("description", next)}
                      />
                      <Next
                        pending={pending}
                        disabled={v.name.trim().length < 2 || v.photos.length === 0}
                        hint={v.photos.length === 0 ? t("look.needPhoto") : v.name.trim().length < 2 ? t("look.needName") : null}
                        onClick={() => savePassport(i)}
                        label={t("next")}
                      />
                    </>
                  ) : null}

                  {s.key === "details" ? (
                    <>
                      <AttributesSection v={v} set={set} rubricFields={rFields} />
                      <p className="text-[12.5px] text-muted">{t("details.durationNote")}</p>
                      <Next pending={pending} onClick={() => savePassport(i)} label={t("next")} />
                    </>
                  ) : null}

                  {s.key === "price" ? (
                    <>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="block">
                          <span className={LABEL}>{t("price.perPlace")}</span>
                          <input className={INPUT} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="20" />
                        </label>
                        <label className="block">
                          <span className={LABEL}>{t("price.currency")}</span>
                          <select className={INPUT} value={currency} onChange={(e) => setCurrency(e.target.value)}>
                            {OFFER_CURRENCIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div>
                        <span className={LABEL}>{t("price.cutoff")}</span>
                        <div className="flex flex-wrap gap-2">
                          {CUTOFFS.map((h) => (
                            <button key={h} type="button" className={`${ADMIN_PILL} ${adminChoiceLook(null, cutoff === h).className}`} aria-pressed={cutoff === h} onClick={() => setCutoff(cutoff === h ? "" : h)}>
                              {t("price.hours", { h })}
                            </button>
                          ))}
                        </div>
                        <p className="mt-1 text-[12.5px] text-muted">{t("price.cutoffHint")}</p>
                      </div>
                      <Next pending={pending} disabled={!(Number(price.replace(",", ".")) > 0)} hint={!(Number(price.replace(",", ".")) > 0) ? t("price.needPrice") : null} onClick={() => savePrice(i)} label={t("next")} />
                    </>
                  ) : null}

                  {s.key === "when" ? (
                    <WhenSection
                      dayLabel={dayLabel}
                      runsLabel={runsLabel}
                      points={points}
                      hall={hall}
                      setHall={setHall}
                      blocks={blocks}
                      setBlocks={setBlocks}
                      weeks={weeks}
                      setWeeks={setWeeks}
                      members={members}
                      teacher={teacher}
                      setTeacher={setTeacher}
                      futureSlots={slotsNow}
                      week={week}
                      companyBase={`/${locale}/cabinet/companies/${companyId}`}
                      pending={pending}
                      onSave={() => saveBlocks(i)}
                      onSkip={slotsNow > 0 ? () => advance(i) : null}
                    />
                  ) : null}

                  {s.key === "pay" ? (
                    <>
                      <p className="text-[12.5px] text-muted">{t("pay.intro")}</p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <button type="button" className={cash ? ADMIN_TOGGLE_ON : ADMIN_TOGGLE_OFF} aria-pressed={cash} onClick={() => setCash(!cash)}>
                          <span className="flex flex-col items-center gap-1 py-2">
                            <LineIcon name="cash" />
                            <span>{cash ? "✓ " : ""}{t("pay.cash")}</span>
                            <span className="text-[12px] font-normal text-muted">{t("pay.cashHint")}</span>
                          </span>
                        </button>
                        <div className={onlineOk ? ADMIN_TOGGLE_ON : ADMIN_TOGGLE_OFF}>
                          <span className="flex flex-col items-center gap-1 py-2">
                            <LineIcon name="card" />
                            <span>{onlineOk ? "✓ " : ""}{t("pay.online")}</span>
                            <span className="text-[12px] font-normal text-muted">
                              {onlineOk ? t("pay.onlineOn") : pay.live ? t("pay.onlineUnit", { unit: pay.unit ?? "" }) : t("pay.onlineOff")}
                            </span>
                          </span>
                        </div>
                      </div>
                      {!pay.live && isOwner ? (
                        <Link href={`/${locale}/cabinet/companies/${companyId}/payments`} className={ADMIN_BUTTON_SECONDARY}>
                          {t("pay.connect")}
                        </Link>
                      ) : !pay.live ? (
                        <p className="text-[12.5px] text-muted">{t("pay.ownerOnly")}</p>
                      ) : null}
                      <div className="rounded-[14px] border border-hairline p-3">
                        <div className="mb-2 text-[11px] uppercase tracking-[0.2em] text-muted">{t("pay.preview")}</div>
                        {buttons.length > 0 ? (
                          <div className="grid gap-2">
                            {buttons.map((b) => (
                              <span key={b.label} className={b.primary ? ADMIN_BUTTON : ADMIN_BUTTON_SECONDARY} aria-hidden>
                                {b.label}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[12.5px] text-down">{t("pay.none")}</p>
                        )}
                      </div>
                      <Next pending={pending} disabled={!cash && !onlineOk} hint={!cash && !onlineOk ? t("pay.none") : null} onClick={() => savePay(i)} label={t("next")} />
                    </>
                  ) : null}

                  {s.key === "publish" ? (
                    passport ? (
                      published ? (
                        <div className="space-y-2">
                          <p className="text-[13px]">{t("publish.doneLong")}</p>
                          <Link href={`/${locale}/product/${passport.slug}`} className={ADMIN_BUTTON}>
                            {t("publish.showcase")}
                          </Link>
                          <Link href={`/${locale}/cabinet/companies/${companyId}/products/${passport.id}`} className={ADMIN_BUTTON_SECONDARY}>
                            {t("publish.card")}
                          </Link>
                        </div>
                      ) : preflight ? (
                        <div className="space-y-3">
                          <Link href={`/${locale}/product/${passport.slug}`} className={ADMIN_BUTTON_SECONDARY} target="_blank">
                            {t("publish.preview")}
                          </Link>
                          <PublishPanel
                            companyId={companyId}
                            productId={passport.id}
                            locale={locale}
                            slug={preflight.slug}
                            ready={preflight.ready}
                            missing={preflight.missing}
                            similar={preflight.similar}
                            canSign={preflight.canSign}
                            aiCheck={preflight.ai}
                          />
                        </div>
                      ) : (
                        <button type="button" className={ADMIN_BUTTON} onClick={() => void loadPreflight(passport.id)}>
                          {t("publish.check")}
                        </button>
                      )
                    ) : null
                  ) : null}

                  {error ? <p className="text-[12.5px] text-down">{errorText(t, error)}</p> : null}
                </div>
              ) : null}
            </section>
          );
        })}
        <p className="text-[12.5px] text-muted">{t("autosave")}</p>
      </div>

      <aside className="hidden lg:block">
        <div className="sticky top-4 space-y-2">
          <div className="text-[11px] uppercase tracking-[0.2em] text-muted">{t("previewTitle")}</div>
          <div className="overflow-hidden rounded-[18px] border border-hairline bg-card">
            {v.photos[0] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={v.photos[0].url} alt="" className="h-44 w-full object-cover" />
            ) : (
              <div className="flex h-44 items-center justify-center text-[12px] text-muted">{t("previewPhoto")}</div>
            )}
            <div className="space-y-2 p-4">
              <div className="text-[11px] uppercase tracking-[0.2em] text-muted">{rubric ? rubricPath(rubricTree, v.rubricId, locale) : ""}</div>
              <div className="text-[17px] font-bold">{v.name || <span className="text-muted">{t("previewName")}</span>}</div>
              <div className="text-[22px] font-bold">{price ? `${price} ${currency}` : <span className="text-[14px] font-normal text-muted">{t("previewPrice")}</span>}</div>
              {week.length > 0 ? (
                <ul className="space-y-1">
                  {week.map((w) => (
                    <li key={`${w.from}${w.to}${w.runs.join()}`} className="flex justify-between rounded-[8px] bg-subtle/60 px-2 py-1 text-[12.5px]">
                      <span>{runsLabel(w.runs)}</span>
                      <span className="num">{w.from}–{w.to}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[12px] text-muted">{t("previewSchedule")}</p>
              )}
              <div className="grid gap-2 pt-1">
                {buttons.map((b) => (
                  <span key={b.label} className={b.primary ? ADMIN_BUTTON : ADMIN_BUTTON_SECONDARY} aria-hidden>
                    {b.label}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}

function Next({
  pending,
  disabled,
  hint,
  onClick,
  label,
}: {
  pending: boolean;
  disabled?: boolean;
  hint?: string | null;
  onClick: () => void;
  label: string;
}) {
  return (
    <div className="space-y-1">
      <button type="button" className={ADMIN_BUTTON} disabled={pending || disabled} onClick={onClick}>
        {label}
      </button>
      {/* Погашенная кнопка всегда говорит почему (правило BG). */}
      {hint ? <p className="text-[12.5px] text-muted">{hint}</p> : null}
    </div>
  );
}

function Path({ done, onlineOk }: { done: Record<SectionKey, boolean>; onlineOk: boolean }) {
  const t = useTranslations("serviceComposer.path");
  const steps: { key: string; ok: boolean; optional?: boolean }[] = [
    { key: "description", ok: done.what && done.look && done.details },
    { key: "price", ok: done.price },
    { key: "schedule", ok: done.when },
    { key: "payment", ok: done.pay, optional: !onlineOk },
    { key: "open", ok: done.publish },
  ];
  const next = steps.findIndex((s) => !s.ok);
  return (
    <ol className="mb-2 grid grid-cols-5 gap-1" aria-label={t("heading")}>
      {steps.map((s, i) => (
        <li key={s.key} className={`min-w-0 text-center text-[11.5px] leading-tight ${i === next ? "text-foreground" : "text-muted"}`} aria-current={i === next ? "step" : undefined}>
          <span
            className={`num mx-auto mb-1 flex h-7 w-7 items-center justify-center rounded-full border text-[12px] font-bold ${
              s.ok ? "border-emerald-500 bg-emerald-500 text-black" : i === next ? "border-accent text-accent" : "border-hairline"
            }`}
            aria-hidden
          >
            {s.ok ? "✓" : i + 1}
          </span>
          <span className="hyphens-auto">{t(s.key)}</span>
        </li>
      ))}
    </ol>
  );
}

type T = ReturnType<typeof useTranslations>;

function WhenSection({
  dayLabel,
  runsLabel,
  points,
  hall,
  setHall,
  blocks,
  setBlocks,
  weeks,
  setWeeks,
  members,
  teacher,
  setTeacher,
  futureSlots,
  week,
  companyBase,
  pending,
  onSave,
  onSkip,
}: {
  dayLabel: (d: WeekdayKey) => string;
  runsLabel: (r: [WeekdayKey, WeekdayKey][]) => string;
  points: ComposerPoint[];
  hall: string | null;
  setHall: (id: string) => void;
  blocks: TimeBlock[];
  setBlocks: (b: TimeBlock[]) => void;
  weeks: string;
  setWeeks: (w: string) => void;
  members: ComposerMember[];
  teacher: string | null;
  setTeacher: (id: string | null) => void;
  futureSlots: number;
  week: WeekRow[];
  companyBase: string;
  pending: boolean;
  onSave: () => void;
  onSkip: (() => void) | null;
}) {
  const t = useTranslations("serviceComposer");
  const patch = (n: number, next: Partial<TimeBlock>) => setBlocks(blocks.map((b, i) => (i === n ? { ...b, ...next } : b)));
  const clash = overlappingDays(blocks);
  const point = points.find((p) => p.id === hall);
  const count = plannedCount(blocks, Number(weeks) || 0);

  if (points.length === 0) {
    return (
      <div className="space-y-2">
        <p className="text-[13px]">{t("when.noHall")}</p>
        <Link href={`${companyBase}/points#add-point`} className={ADMIN_BUTTON_SECONDARY}>
          {t("when.addHall")}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {futureSlots > 0 ? (
        <div className="rounded-[14px] border border-emerald-500/40 p-3 text-[13px]">
          <div className="font-semibold">{t("when.already", { count: futureSlots })}</div>
          {week.map((w) => (
            <div key={`${w.from}${w.to}${w.runs.join()}`} className="flex justify-between text-[12.5px] text-muted-strong">
              <span>{runsLabel(w.runs)}</span>
              <span className="num">{w.from}–{w.to}</span>
            </div>
          ))}
          <p className="mt-1 text-[12px] text-muted">{t("when.alreadyHint")}</p>
        </div>
      ) : null}

      <div>
        <span className={LABEL}>{t("when.hall")}</span>
        <div className="flex flex-wrap gap-2">
          {points.map((p) => (
            <button key={p.id} type="button" className={`${ADMIN_PILL} ${adminChoiceLook(null, hall === p.id).className}`} aria-pressed={hall === p.id} onClick={() => setHall(p.id)}>
              {p.name}
            </button>
          ))}
        </div>
        {point?.hours ? <p className="mt-1 text-[12.5px] text-muted">{t("when.hours", { hours: point.hours })}</p> : null}
      </div>

      <div className="space-y-3">
        <span className={LABEL}>{t("when.blocks")}</span>
        {blocks.length === 0 ? (
          <>
            <p className="text-[12.5px] text-muted">{t("when.blocksHint")}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setBlocks(blockTemplate("one"))}>
                {t("when.tplOne")}
              </button>
              <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setBlocks(blockTemplate("split"))}>
                {t("when.tplSplit")}
              </button>
            </div>
          </>
        ) : null}
        {blocks.map((b, n) => {
          const problem = blockProblem(b);
          const mins = blockMinutes(b);
          return (
            <div key={n} className="space-y-2 rounded-[14px] border border-hairline bg-subtle/30 p-3">
              <div className="flex items-center gap-2">
                <span className="text-[14px] font-semibold">{t("when.block", { n: n + 1 })}</span>
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted">
                  {b.days.length ? runsLabel(dayRuns(b.days)) : t("when.noDays")}
                  {mins ? ` · ${t("when.minutes", { m: mins })}` : ""}
                </span>
                <button type="button" className={`${ADMIN_PILL} ${adminChoiceLook(null, false).className}`} onClick={() => setBlocks(blocks.filter((_, i) => i !== n))}>
                  {t("when.remove")}
                </button>
              </div>
              <div className="grid grid-cols-7 gap-1">
                {WEEKDAY_KEYS.map((d) => {
                  const on = b.days.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      className={`${on ? ADMIN_TOGGLE_ON : ADMIN_TOGGLE_OFF} !px-0`}
                      onClick={() => patch(n, { days: on ? b.days.filter((x) => x !== d) : [...b.days, d] })}
                    >
                      {dayLabel(d)}
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["weekdays", WEEKDAY_KEYS.slice(0, 5)],
                    ["weekend", WEEKDAY_KEYS.slice(5)],
                    ["everyDay", [...WEEKDAY_KEYS]],
                  ] as const
                ).map(([k, days]) => (
                  <button key={k} type="button" className={`${ADMIN_PILL} ${adminChoiceLook(null, false).className}`} onClick={() => patch(n, { days: [...days] })}>
                    {t(`when.quick.${k}`)}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-3 gap-2">
                <label className="block min-w-0">
                  <span className={LABEL}>{t("when.from")}</span>
                  <input className={`${INPUT} num`} inputMode="numeric" value={b.from} onChange={(e) => patch(n, { from: e.target.value })} placeholder="18:30" />
                </label>
                <label className="block min-w-0">
                  <span className={LABEL}>{t("when.to")}</span>
                  <input className={`${INPUT} num`} inputMode="numeric" value={b.to} onChange={(e) => patch(n, { to: e.target.value })} placeholder="19:30" />
                </label>
                <label className="block min-w-0">
                  <span className={LABEL}>{t("when.seats")}</span>
                  <input className={INPUT} inputMode="numeric" value={b.seats} onChange={(e) => patch(n, { seats: e.target.value })} />
                </label>
              </div>
              {problem && problem !== "days_empty" ? <p className="text-[12.5px] text-down">{t(`error.block.${problem}`)}</p> : null}
            </div>
          );
        })}
        {blocks.length > 0 && blocks.length < MAX_BLOCKS ? (
          <button
            type="button"
            className={ADMIN_BUTTON_QUIET}
            onClick={() => setBlocks([...blocks, { days: [], from: "08:00", to: "09:00", seats: blocks[0]?.seats ?? "12" }])}
          >
            {t("when.addBlock")}
          </button>
        ) : null}
        {clash.length > 0 ? <p className="text-[12.5px] text-down">{t("error.blocks_overlap_days", { days: clash.map(dayLabel).join(", ") })}</p> : null}
      </div>

      {blocks.length > 0 ? (
        <>
          <label className="block max-w-[200px]">
            <span className={LABEL}>{t("when.weeks")}</span>
            <input className={INPUT} inputMode="numeric" value={weeks} onChange={(e) => setWeeks(e.target.value)} />
          </label>
          {members.length > 0 ? (
            <div>
              <span className={LABEL}>{t("when.teacher")}</span>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={`${ADMIN_PILL} ${adminChoiceLook(null, teacher === null).className}`} aria-pressed={teacher === null} onClick={() => setTeacher(null)}>
                  {t("when.teacherLater")}
                </button>
                {members.map((m) => (
                  <button key={m.userId} type="button" className={`${ADMIN_PILL} ${adminChoiceLook(null, teacher === m.userId).className}`} aria-pressed={teacher === m.userId} onClick={() => setTeacher(m.userId)}>
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <p className="text-[12.5px] text-muted">{t("when.count", { count })}</p>
          <button type="button" className={ADMIN_BUTTON} disabled={pending} onClick={onSave}>
            {t("when.save")}
          </button>
        </>
      ) : null}
      {onSkip ? (
        <button type="button" className={ADMIN_BUTTON_SECONDARY} disabled={pending} onClick={onSkip}>
          {t("next")}
        </button>
      ) : null}
    </div>
  );
}

function weekLine(week: WeekRow[], runsLabel: (r: [WeekdayKey, WeekdayKey][]) => string): string {
  return week.map((w) => `${runsLabel(w.runs)} ${w.from}–${w.to}`).join(" · ");
}

function rubricPath(tree: RubricNode[], id: string | null, locale: string): string {
  const out: string[] = [];
  const walk = (nodes: RubricNode[], trail: RubricNode[]): boolean => {
    for (const n of nodes) {
      if (n.id === id) {
        for (const x of [...trail, n]) out.push(rubricName(x.names, locale) || x.slug);
        return true;
      }
      if (walk(n.children ?? [], [...trail, n])) return true;
    }
    return false;
  };
  walk(tree, []);
  return out.join(" › ");
}

function errorText(t: T, code: string): string {
  const key = `error.${code}`;
  return t.has(key as never) ? t(key as never) : t("error.generic", { code });
}
