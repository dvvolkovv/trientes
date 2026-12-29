"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { createProduct, publishPreflight, updateProduct } from "@/app/actions/products";
import { saveOffer } from "@/app/actions/offers";
import { createClassSlots, setSessionSpan } from "@/app/actions/classes";
import { AttributesSection, CategoryTiles, NameSection, PhotosSection, RubricSection, TextSection, useProductMedia } from "@/components/product/sections";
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
  sessionTemplate,
  validSession,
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
  saveButtonClass,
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
const ALL_SECTIONS: { key: SectionKey; icon: LineIconName }[] = [
  { key: "what", icon: "book" },
  { key: "look", icon: "camera" },
  { key: "details", icon: "list" },
  { key: "price", icon: "tag" },
  { key: "when", icon: "cal" },
  { key: "pay", icon: "card" },
  { key: "publish", icon: "eye" },
];

const CUTOFFS = ["2", "12", "24"] as const;

/**
 * Что заводит этот экран (слайс JD): занятие или абонемент. У абонемента нет своего
 * расписания — он тратится на занятия, — поэтому раздела «Где и когда» у него нет вовсе,
 * а вместо цены за место спрашиваются условия: сколько посещений, сколько дней, на что.
 */
export type ComposerKind = "CLASS" | "PASS" | "SERVICE" | "BOOKING";

/**
 * Индивидуальная услуга и аренда (слайс JE). Своего расписания у них нет: записи на
 * услугу и сетки брони в проекте нет ни одной строкой, — поэтому они продаются, как
 * абонемент: кассой всегда и кнопкой «Купить» по ссылке оплаты. Направление справочника
 * рубрик у них не спрашивается — ось у них категория каталога (`axisFor`, FX).
 */
export function isServiceKind(kind: ComposerKind): boolean {
  return kind === "SERVICE" || kind === "BOOKING";
}
export type ComposerClassOffer = { productId: string; name: string };

export function composerSections(kind: ComposerKind): { key: SectionKey; icon: LineIconName }[] {
  // Время приёма у услуги и аренды — по желанию (слайс JF), у абонемента его нет вовсе:
  // он тратится на занятия, своего расписания у него нет.
  return kind === "PASS" ? ALL_SECTIONS.filter((s) => s.key !== "when") : ALL_SECTIONS;
}

export function ServiceComposer({
  kind = "CLASS",
  classOffers = [],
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
  spanMax = null,
  futureSlots,
  week,
  imageAi,
}: {
  kind?: ComposerKind;
  /** Занятия предприятия, к которым можно привязать абонемент (пусто — к любому). */
  classOffers?: ComposerClassOffer[];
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
  /** Сколько сеансов подряд покупатель вправе взять одной записью (слайс JM); пусто — выбора нет. */
  spanMax?: number | null;
  /** Будущие занятия этого предложения и неделя одной строкой — по живым слотам. */
  futureSlots: number;
  week: WeekRow[];
  imageAi: { remaining: number } | null;
}) {
  const t = useTranslations("serviceComposer");
  const tw = useTranslations("cabinetClasses");
  const tb = useTranslations("classes");
  const router = useRouter();
  const SECTIONS = composerSections(kind);
  const isPass = kind === "PASS";
  const isService = isServiceKind(kind);
  // Всё, кроме занятия, продаётся, а не записывается: касса и «Купить» (DJ, FU).
  const sold = kind !== "CLASS";
  const tp = useTranslations("products");
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [v, setV] = useState<ProductFormValues>(() => draft?.values ?? { ...emptyProduct(locale), kind });
  const set = <K extends keyof ProductFormValues>(key: K, value: ProductFormValues[K]) =>
    setV((prev) => ({ ...prev, [key]: value }));
  const { upload, uploadPhotos, uploading, rights, setRights, mediaError } = useProductMedia(companyId, v, set);
  const [passport, setPassport] = useState(draft ? { id: draft.id, slug: draft.slug } : null);
  const [published, setPublished] = useState(Boolean(draft?.published));
  // У услуги ось — категория каталога, а у пустой формы она уже «другое» (`emptyProduct`):
  // пройденным раздел считаем, когда категорию выбрали руками или позиция уже заведена.
  const [categoryPicked, setCategoryPicked] = useState(Boolean(draft));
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
  // Условия абонемента — те же поля, что у формы цены (DJ). Пусто — «без ограничений».
  const [passVisits, setPassVisits] = useState(offerBase.passVisits);
  const [passValidDays, setPassValidDays] = useState(offerBase.passValidDays);
  const [passAppliesTo, setPassAppliesTo] = useState(offerBase.passAppliesToProductId);

  // Время занятий блоками.
  const [blocks, setBlocks] = useState<TimeBlock[]>([]);
  const [hall, setHall] = useState<string | null>(points[0]?.id ?? null);
  const [room, setRoom] = useState("");
  const [weeks, setWeeks] = useState("4");
  const [teacher, setTeacher] = useState<string | null>(null);
  // Сеанс услуги и аренды, минут (JF): окно приёма сервер режет на сеансы по одному месту.
  const [sessionLen, setSessionLen] = useState("60");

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
    what: isService ? categoryPicked : Boolean(v.rubricId),
    look: Boolean(passport) && v.name.trim().length > 1 && v.photos.length > 0,
    details: detailsDone,
    price: offerSaved,
    when: slotsNow > 0,
    // Абонемент продаёт касса всегда (DJ): ему не нужен ни один способ сверх неё.
    pay: payDone && (sold || cash || onlineOk),
    publish: published,
  };
  // Время приёма услуги — по желанию: незаполненное оно путь не держит (JF).
  const optional = (key: SectionKey) => isService && key === "when";
  const firstTodo = SECTIONS.findIndex((s) => !done[s.key] && !optional(s.key));
  // Вариант B (согласован владельцем 26.12): один раздел на экране, сверху полоса и
  // плитки разделов. Открыт всегда ровно один — у экрана на раздел «свёрнутого всё» нет.
  const [open, setOpenRaw] = useState<number>(() => {
    // Абонемент из ссылки `?kind=PASS`: вид уже выбран, и экран открывается на
    // направлении, а не на повторном вопросе «что заводим».
    return firstTodo < 0 ? SECTIONS.length - 1 : firstTodo;
  });
  const setOpen = (i: number) => {
    setOpenRaw(i);
    // Новый раздел начинается сверху: иначе на телефоне человек оказывается в середине
    // чужой формы и не видит её заголовка.
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };
  // Запирать есть смысл, только пока занятия ещё нет: без строки паспорта цене и времени
  // занятий некуда лечь. У заведённого занятия открыто всё — иначе человек, пришедший
  // добавить расписание, упирался в «сначала выберите направление» (живой прогон 26.12).
  const unlockedUpTo = passport ? SECTIONS.length - 1 : firstTodo < 0 ? SECTIONS.length - 1 : firstTodo;

  // У абонемента нет «записи»: он продаётся, и публикация открывает продажу, а не запись.
  const SOLD_WORDS: Partial<Record<string, string>> = {
    "publish.title": "pass.publishTitle",
    "publish.done": "pass.publishDone",
    "publish.doneLong": isService ? `${kind.toLowerCase()}.publishDoneLong` : "pass.publishDoneLong",
    "publish.card": isService ? `${kind.toLowerCase()}.publishCard` : "pass.publishCard",
    // «Ученик» — слово занятия: продаваемое видит покупатель (живой прогон JE).
    "publish.hint": "sold.publishHint",
    "publish.preview": "sold.publishPreview",
    previewTitle: "sold.previewTitle",
    previewName: "sold.previewName",
  };
  const w = (key: string) => (sold && SOLD_WORDS[key] ? t(SOLD_WORDS[key] as never) : t(key as never));
  // Ключ слов для услуги или аренды: `service.*` и `booking.*`.
  const sk = kind === "BOOKING" ? "booking" : "service";
  const sectionTitle = (key: SectionKey) => (isService && key === "when" ? t("session.title") : w(`${key}.title`));
  const dayLabel = (d: WeekdayKey) => tw(`weekday.${d}`);
  const runsLabel = (runs: [WeekdayKey, WeekdayKey][]) =>
    runs.map(([a, z]) => (a === z ? dayLabel(a) : `${dayLabel(a)}–${dayLabel(z)}`)).join(", ");

  function advance(from: number) {
    setError(null);
    // «Дальше» ведёт в следующий раздел по порядку — экран на раздел (вариант B).
    setOpen(Math.min(from + 1, SECTIONS.length - 1));
  }

  // ——— записи разделов ———
  function savePassport(i: number) {
    setError(null);
    start(async () => {
      const payload = productPayload({ ...v, kind });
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
      if (SECTIONS[i].key === "details") setDetailsDone(true);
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
      unit: base.unit || (isPass ? "visit" : kind === "SERVICE" ? "service" : kind === "BOOKING" ? "hour" : "place"),
      cancelCutoffHours: sold ? base.cancelCutoffHours : cutoff,
      ...(isPass ? { passVisits, passValidDays, passAppliesToProductId: passAppliesTo } : {}),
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
    const session = isService ? validSession(sessionLen) : null;
    if (isService && session === null) return setError("slots.session_invalid");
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
          capacity: isService ? 1 : Number(b.seats),
          sessionMin: session,
          weekdays: b.days,
          weeks: Number(weeks),
          pointId: hall,
          room: room.trim() || null,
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
      advance(i);
    });
  }

  function savePay(i: number) {
    if (!passport) return;
    setError(null);
    if (!sold && !cash && !onlineOk) return setError("pay_none");
    start(async () => {
      const r = await saveOffer(companyId, passport.id, offerInput(cash));
      if (!r.ok) {
        setError(r.reason);
        return;
      }
      setPayDone(true);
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
    what: isService
      ? categoryPicked
        ? tp(`category.${v.category}` as never)
        : t("what.hint")
      : rubric
        ? rubricPath(rubricTree, v.rubricId, locale)
        : t("what.hint"),
    look: v.name ? t("look.summary", { name: v.name, photos: v.photos.length }) : t("look.hint"),
    details: v.attributes.filter((a) => a.value.trim()).length > 0
      ? t("details.summary", { count: v.attributes.filter((a) => a.value.trim()).length })
      : t("details.hint"),
    price: offerSaved
      ? isPass
        ? t("pass.summary", { price: `${price} ${currency}`, terms: passTerms(t, passVisits, passValidDays) })
        : isService
          ? t(`${sk}.summary`, { price: `${price} ${currency}` })
          : t("price.summary", { price: `${price} ${currency}`, hours: cutoff || "—" })
      : t(isPass ? "pass.hint" : isService ? `${sk}.hint` : "price.hint"),
    when: isService
      ? slotsNow > 0
        ? t("session.summary", { count: slotsNow, week: weekLine(week, runsLabel) || "—" })
        : t("session.hint")
      : slotsNow > 0
        ? t("when.summary", { count: slotsNow, week: weekLine(week, runsLabel) || "—" })
        : t("when.hint"),
    pay: sold
      ? [t("pass.tillShort"), onlineOk ? t("pay.onlineShort") : null].filter(Boolean).join(" + ")
      : [onlineOk ? t("pay.onlineShort") : null, cash ? t("pay.cashShort") : null].filter(Boolean).join(" + ") || t("pay.hint"),
    publish: published ? w("publish.done") : w("publish.hint"),
  };

  const buttons = useMemo(
    () =>
      sold
        ? onlineOk
          ? [{ primary: true, label: t("pass.buyLabel", { price: price ? `${price} ${currency}` : "" }) }]
          : isService
            ? [{ primary: true, label: tp("buy.action.order") }]
            : []
        : [
        onlineOk ? { primary: true, label: tb("book.payOnline", { price: price ? `${price} ${currency}` : "" }) } : null,
        cash
          ? { primary: !onlineOk, label: onlineOk ? tb("book.payCash") : tb("book.action") }
          : null,
      ].filter((x): x is { primary: boolean; label: string } => Boolean(x)),
    [sold, isService, onlineOk, cash, price, currency, tb, t, tp],
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-3">
        <div className="space-y-2">
          <div className="flex gap-1" aria-hidden>
            {SECTIONS.map((s, i) => (
              <span
                key={s.key}
                className={`h-1.5 flex-1 rounded-full ${i === open ? "bg-accent" : done[s.key] ? "bg-accent/60" : "bg-hairline"}`}
              />
            ))}
          </div>
          <p className="text-[12.5px] text-muted">{t("stepOf", { n: open + 1, total: SECTIONS.length })}</p>
          <div className="flex flex-wrap gap-2" role="tablist">
            {SECTIONS.map((s, i) => {
              const locked = i > unlockedUpTo && !done[s.key];
              const look = adminChoiceLook(null, i === open);
              return (
                <button
                  key={s.key}
                  type="button"
                  role="tab"
                  aria-selected={i === open}
                  disabled={locked}
                  title={locked ? t("locked", { n: unlockedUpTo + 1 }) : undefined}
                  onClick={() => setOpen(i)}
                  className={`${ADMIN_PILL} ${look.className} ${locked ? "opacity-45" : ""}`}
                >
                  {done[s.key] && i !== open ? "✓ " : ""}
                  {sectionTitle(s.key)}
                </button>
              );
            })}
          </div>
        </div>
        {SECTIONS.map((s, i) => {
          if (i !== open) return null;
          const isOpen = true;
          const ok = done[s.key];
          return (
            <section key={s.key} className="rounded-[18px] border border-hairline bg-card">
              <header className="flex items-center gap-3 p-4">
                <LineIcon name={s.icon} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[18px] font-bold">{sectionTitle(s.key)}</span>
                  <span className={`block text-[12.5px] ${ok ? "text-muted-strong" : "text-muted"}`}>{summary[s.key]}</span>
                </span>
              </header>
              {isOpen ? (
                <div className="space-y-4 border-t border-hairline px-4 pb-4 pt-4">
                  {s.key === "what" ? (
                    <>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {(
                          [
                            ["CLASS", "people", "kindClass"],
                            ["PASS", "ticket", "kindPass"],
                            ["SERVICE", "people", "kindService"],
                            ["BOOKING", "cal", "kindBooking"],
                          ] as const
                        ).map(([k, icon, label]) => {
                          const on = kind === k;
                          const body = (
                            <>
                              <LineIcon name={icon} />
                              <span className="text-[14px] font-semibold">{t(`what.${label}`)}</span>
                              <span className="text-[12px] text-muted">{t(`what.${label}Hint`)}</span>
                            </>
                          );
                          // Вид меняется только до первой записи: у заведённой позиции свой
                          // тип, и переписать занятие в абонемент значило бы спрятать его
                          // расписание (правило BI).
                          return on || passport ? (
                            <span key={k} className={`${ADMIN_TILE_CHOICE} ${adminChoiceLook(null, on).className} ${!on ? "opacity-45" : ""}`} aria-current={on ? "true" : undefined}>
                              {body}
                            </span>
                          ) : (
                            <Link key={k} href={`/${locale}/cabinet/companies/${companyId}/services/new?kind=${k}`} className={`${ADMIN_TILE_CHOICE} ${adminChoiceLook(null, false).className}`}>
                              {body}
                            </Link>
                          );
                        })}
                        <Link href={`/${locale}/cabinet/companies/${companyId}/products/new`} className={`${ADMIN_TILE_CHOICE} ${adminChoiceLook(null, false).className}`}>
                          <LineIcon name="voucher" />
                          <span className="text-[14px] font-semibold">{t("what.kindOther")}</span>
                          <span className="text-[12px] text-muted">{t("what.kindOtherHint")}</span>
                        </Link>
                      </div>
                      {isService ? (
                        <CategoryTiles
                          v={v}
                          set={(key, value) => {
                            if (key === "category") setCategoryPicked(true);
                            set(key, value);
                          }}
                        />
                      ) : (
                        <RubricSection v={v} set={set} tree={rubricTree} locale={locale} companyId={companyId} compact />
                      )}
                      <p className="text-[12.5px] text-muted">{t("what.noOwnQuestion")}</p>
                      <Next
                        pending={pending}
                        disabled={!done.what}
                        hint={!done.what ? t(isService ? "what.needCategory" : "what.needRubric") : null}
                        onClick={() => advance(i)}
                        label={t("next")}
                      />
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
                      {sold ? null : <p className="text-[12.5px] text-muted">{t("details.durationNote")}</p>}
                      <Next pending={pending} onClick={() => savePassport(i)} label={t("next")} />
                    </>
                  ) : null}

                  {s.key === "price" ? (
                    <>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="block">
                          <span className={LABEL}>{t(isPass ? "pass.price" : isService ? `${sk}.price` : "price.perPlace")}</span>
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
                      {isPass ? (
                        <PassTerms
                          visits={passVisits}
                          setVisits={setPassVisits}
                          days={passValidDays}
                          setDays={setPassValidDays}
                          appliesTo={passAppliesTo}
                          setAppliesTo={setPassAppliesTo}
                          classOffers={classOffers}
                        />
                      ) : isService ? (
                        <p className="text-[12.5px] text-muted">{t(`${sk}.priceNote`)}</p>
                      ) : (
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
                      )}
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
                      room={room}
                      setRoom={setRoom}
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
                      onSkip={slotsNow > 0 || isService ? () => advance(i) : null}
                      sessions={isService}
                      sessionLen={sessionLen}
                      setSessionLen={setSessionLen}
                    />
                  ) : null}
                  {s.key === "when" && isService && passport ? (
                    <SpanMaxField companyId={companyId} productId={passport.id} initial={spanMax} />
                  ) : null}

                  {s.key === "pay" && sold ? (
                    <>
                      <div className={ADMIN_TOGGLE_ON}>
                        <span className="flex flex-col items-center gap-1 py-2">
                          <LineIcon name="receipt" />
                          <span>✓ {t("pass.till")}</span>
                          <span className="text-[12px] font-normal text-muted">{t(isService ? "service.tillHint" : "pass.tillHint")}</span>
                        </span>
                      </div>
                      <div className={onlineOk ? ADMIN_TOGGLE_ON : ADMIN_TOGGLE_OFF}>
                        <span className="flex flex-col items-center gap-1 py-2">
                          <LineIcon name="card" />
                          <span>{onlineOk ? "✓ " : ""}{t("pay.online")}</span>
                          <span className="text-[12px] font-normal text-muted">
                            {onlineOk ? t(isService ? "service.onlineOn" : "pass.onlineOn") : pay.live ? t("pay.onlineUnit", { unit: pay.unit ?? "" }) : t("pay.onlineOff")}
                          </span>
                        </span>
                      </div>
                      {!pay.live && isOwner ? (
                        <Link href={`/${locale}/cabinet/companies/${companyId}/payments`} className={ADMIN_BUTTON_SECONDARY}>
                          {t("pay.connect")}
                        </Link>
                      ) : !pay.live ? (
                        <p className="text-[12.5px] text-muted">{t("pay.ownerOnly")}</p>
                      ) : null}
                      <Next pending={pending} onClick={() => savePay(i)} label={t("next")} />
                    </>
                  ) : null}

                  {s.key === "pay" && !sold ? (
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
                          <p className="text-[13px]">{w("publish.doneLong")}</p>
                          <Link href={`/${locale}/product/${passport.slug}`} className={ADMIN_BUTTON}>
                            {t("publish.showcase")}
                          </Link>
                          <Link href={`/${locale}/cabinet/companies/${companyId}/products/${passport.id}`} className={ADMIN_BUTTON_SECONDARY}>
                            {w("publish.card")}
                          </Link>
                        </div>
                      ) : preflight ? (
                        <div className="space-y-3">
                          <Link href={`/${locale}/product/${passport.slug}`} className={ADMIN_BUTTON_SECONDARY} target="_blank">
                            {w("publish.preview")}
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
                  {i > 0 ? (
                    <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setOpen(i - 1)} disabled={pending}>
                      {t("back")}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </section>
          );
        })}
        <p className="text-[12.5px] text-muted">{t("autosave")}</p>
      </div>

      <aside className="hidden lg:block">
        <div className="sticky top-4 space-y-2">
          <div className="text-[11px] uppercase tracking-[0.2em] text-muted">{w("previewTitle")}</div>
          <div className="overflow-hidden rounded-[18px] border border-hairline bg-card">
            {v.photos[0] ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={v.photos[0].url} alt="" className="h-44 w-full object-cover" />
            ) : (
              <div className="flex h-44 items-center justify-center text-[12px] text-muted">{t("previewPhoto")}</div>
            )}
            <div className="space-y-2 p-4">
              <div className="text-[11px] uppercase tracking-[0.2em] text-muted">
                {isService ? (categoryPicked ? tp(`category.${v.category}` as never) : "") : rubric ? rubricPath(rubricTree, v.rubricId, locale) : ""}
              </div>
              <div className="text-[17px] font-bold">{v.name || <span className="text-muted">{w("previewName")}</span>}</div>
              <div className="text-[22px] font-bold">{price ? `${price} ${currency}` : <span className="text-[14px] font-normal text-muted">{t("previewPrice")}</span>}</div>
              {isService ? null : isPass ? (
                <p className="text-[12.5px] text-muted-strong">{passTerms(t, passVisits, passValidDays)}</p>
              ) : week.length > 0 ? (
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

type T = ReturnType<typeof useTranslations>;

function WhenSection({
  dayLabel,
  runsLabel,
  points,
  hall,
  setHall,
  room,
  setRoom,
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
  sessions = false,
  sessionLen = "60",
  setSessionLen,
}: {
  dayLabel: (d: WeekdayKey) => string;
  runsLabel: (r: [WeekdayKey, WeekdayKey][]) => string;
  points: ComposerPoint[];
  hall: string | null;
  setHall: (id: string) => void;
  room: string;
  setRoom: (v: string) => void;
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
  /** Время приёма услуги и аренды (JF): окна вместо занятий, сеанс вместо мест. */
  sessions?: boolean;
  sessionLen?: string;
  setSessionLen?: (v: string) => void;
}) {
  const t = useTranslations("serviceComposer");
  // Слова раздела у услуги свои («окно приёма», «сеанс»), общие — день, «с», «до».
  const k = (key: string) => (sessions ? `session.${key}` : `when.${key}`);
  const patch = (n: number, next: Partial<TimeBlock>) => setBlocks(blocks.map((b, i) => (i === n ? { ...b, ...next } : b)));
  const clash = overlappingDays(blocks);
  const point = points.find((p) => p.id === hall);
  const count = plannedCount(blocks, Number(weeks) || 0, sessions ? validSession(sessionLen) ?? 0 : null);

  if (points.length === 0) {
    return (
      <div className="space-y-2">
        <p className="text-[13px]">{t(k("noHall") as never)}</p>
        <Link href={`${companyBase}/points#add-point`} className={ADMIN_BUTTON_SECONDARY}>
          {t(k("addHall") as never)}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {futureSlots > 0 ? (
        <div className="rounded-[14px] border border-emerald-500/40 p-3 text-[13px]">
          <div className="font-semibold">{t(k("already") as "when.already", { count: futureSlots })}</div>
          {week.map((w) => (
            <div key={`${w.from}${w.to}${w.runs.join()}`} className="flex justify-between text-[12.5px] text-muted-strong">
              <span>{runsLabel(w.runs)}</span>
              <span className="num">{w.from}–{w.to}</span>
            </div>
          ))}
          <p className="mt-1 text-[12px] text-muted">{t(k("alreadyHint") as never)}</p>
        </div>
      ) : null}

      <div>
        <span className={LABEL}>{t(k("hall") as never)}</span>
        <div className="flex flex-wrap gap-2">
          {points.map((p) => (
            <button key={p.id} type="button" className={`${ADMIN_PILL} ${adminChoiceLook(null, hall === p.id).className}`} aria-pressed={hall === p.id} onClick={() => setHall(p.id)}>
              {p.name}
            </button>
          ))}
        </div>
        {point?.hours ? <p className="mt-1 text-[12.5px] text-muted">{t("when.hours", { hours: point.hours })}</p> : null}
      </div>

      <label className="block">
        <span className={LABEL}>{t("when.room")}</span>
        <input className={INPUT} value={room} maxLength={40} onChange={(e) => setRoom(e.target.value)} placeholder={t("when.roomPlaceholder")} />
        <span className="mt-1 block text-[12px] text-muted">{t("when.roomHint")}</span>
      </label>

      <div className="space-y-3">
        <span className={LABEL}>{t(k("blocks") as never)}</span>
        {blocks.length === 0 ? (
          <>
            <p className="text-[12.5px] text-muted">{t(k("blocksHint") as never)}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setBlocks(sessions ? sessionTemplate("one") : blockTemplate("one"))}>
                {t(k("tplOne") as never)}
              </button>
              <button type="button" className={ADMIN_BUTTON_SECONDARY} onClick={() => setBlocks(sessions ? sessionTemplate("split") : blockTemplate("split"))}>
                {t(k("tplSplit") as never)}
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
              <div className={`grid ${sessions ? "grid-cols-2" : "grid-cols-3"} gap-2`}>
                <label className="block min-w-0">
                  <span className={LABEL}>{t("when.from")}</span>
                  <input className={`${INPUT} num`} inputMode="numeric" value={b.from} onChange={(e) => patch(n, { from: e.target.value })} placeholder="18:30" />
                </label>
                <label className="block min-w-0">
                  <span className={LABEL}>{t("when.to")}</span>
                  <input className={`${INPUT} num`} inputMode="numeric" value={b.to} onChange={(e) => patch(n, { to: e.target.value })} placeholder="19:30" />
                </label>
                {sessions ? null : (
                  <label className="block min-w-0">
                    <span className={LABEL}>{t("when.seats")}</span>
                    <input className={INPUT} inputMode="numeric" value={b.seats} onChange={(e) => patch(n, { seats: e.target.value })} />
                  </label>
                )}
              </div>
              {problem && problem !== "days_empty" ? <p className="text-[12.5px] text-down">{t(`error.block.${problem}`)}</p> : null}
            </div>
          );
        })}
        {blocks.length > 0 && blocks.length < MAX_BLOCKS ? (
          <button
            type="button"
            className={ADMIN_BUTTON_QUIET}
            onClick={() => setBlocks([...blocks, { days: [], from: sessions ? "10:00" : "08:00", to: sessions ? "14:00" : "09:00", seats: sessions ? "1" : (blocks[0]?.seats ?? "12") }])}
          >
            {t(k("addBlock") as never)}
          </button>
        ) : null}
        {clash.length > 0 ? <p className="text-[12.5px] text-down">{t("error.blocks_overlap_days", { days: clash.map(dayLabel).join(", ") })}</p> : null}
      </div>

      {blocks.length > 0 ? (
        <>
          {sessions ? (
            <label className="block max-w-[260px]">
              <span className={LABEL}>{t("session.length")}</span>
              <input className={`${INPUT} num`} inputMode="numeric" value={sessionLen} onChange={(e) => setSessionLen?.(e.target.value)} />
              <span className="mt-1 block text-[12.5px] text-muted">{t("session.lengthHint")}</span>
            </label>
          ) : null}
          <label className="block max-w-[200px]">
            <span className={LABEL}>{t("when.weeks")}</span>
            <input className={INPUT} inputMode="numeric" value={weeks} onChange={(e) => setWeeks(e.target.value)} />
          </label>
          {members.length > 0 ? (
            <div>
              <span className={LABEL}>{t(k("teacher") as never)}</span>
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
          <p className="text-[12.5px] text-muted">{t(k("count") as "when.count", { count })}</p>
          <button type="button" className={ADMIN_BUTTON} disabled={pending} onClick={onSave}>
            {t(k("save") as never)}
          </button>
        </>
      ) : null}
      {onSkip ? (
        <button type="button" className={ADMIN_BUTTON_SECONDARY} disabled={pending} onClick={onSkip}>
          {sessions && futureSlots === 0 ? t("session.skip") : t("next")}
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

/** Условия абонемента одной строкой: «10 посещений · 60 дн.» или «без ограничений». */
function passTerms(t: T, visits: string, days: string): string {
  const v = visits.trim();
  const d = days.trim();
  return [v ? t("pass.termsVisits", { count: v }) : t("pass.termsUnlimited"), d ? t("pass.termsDays", { count: d }) : null]
    .filter(Boolean)
    .join(" · ");
}

function PassTerms({
  visits,
  setVisits,
  days,
  setDays,
  appliesTo,
  setAppliesTo,
  classOffers,
}: {
  visits: string;
  setVisits: (v: string) => void;
  days: string;
  setDays: (v: string) => void;
  appliesTo: string;
  setAppliesTo: (v: string) => void;
  classOffers: ComposerClassOffer[];
}) {
  const t = useTranslations("serviceComposer");
  return (
    <div className="space-y-3">
      <div>
        <span className={LABEL}>{t("pass.visits")}</span>
        <div className="flex flex-wrap gap-2">
          {(["", "4", "8", "10", "12"] as const).map((n) => (
            <button key={n || "all"} type="button" className={`${ADMIN_PILL} ${adminChoiceLook(null, visits === n).className}`} aria-pressed={visits === n} onClick={() => setVisits(n)}>
              {n ? n : t("pass.unlimited")}
            </button>
          ))}
        </div>
        <input className={`${INPUT} mt-2 max-w-[160px]`} inputMode="numeric" value={visits} onChange={(e) => setVisits(e.target.value)} placeholder="10" aria-label={t("pass.visits")} />
      </div>
      <div>
        <span className={LABEL}>{t("pass.days")}</span>
        <div className="flex flex-wrap gap-2">
          {(["30", "60", "90", "365", ""] as const).map((n) => (
            <button key={n || "none"} type="button" className={`${ADMIN_PILL} ${adminChoiceLook(null, days === n).className}`} aria-pressed={days === n} onClick={() => setDays(n)}>
              {n ? t("pass.daysN", { count: n }) : t("pass.noLimit")}
            </button>
          ))}
        </div>
        <p className="mt-1 text-[12.5px] text-muted">{t("pass.daysHint")}</p>
      </div>
      {classOffers.length > 0 ? (
        <div>
          <span className={LABEL}>{t("pass.appliesTo")}</span>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${ADMIN_PILL} ${adminChoiceLook(null, appliesTo === "").className}`} aria-pressed={appliesTo === ""} onClick={() => setAppliesTo("")}>
              {t("pass.anyClass")}
            </button>
            {classOffers.map((o) => (
              <button key={o.productId} type="button" className={`${ADMIN_PILL} ${adminChoiceLook(null, appliesTo === o.productId).className}`} aria-pressed={appliesTo === o.productId} onClick={() => setAppliesTo(o.productId)}>
                {o.name}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-[12.5px] text-muted">{t("pass.noClasses")}</p>
      )}
    </div>
  );
}

/**
 * «Сколько сеансов подряд можно взять одной записью» (слайс JM). Своя кнопка, а не часть
 * сохранения окон: предел меняют и тогда, когда расписание уже стоит. Пусто — выбора длины
 * нет, покупатель берёт один сеанс.
 */
function SpanMaxField({ companyId, productId, initial }: { companyId: string; productId: string; initial: number | null }) {
  const t = useTranslations("serviceComposer");
  const [value, setValue] = useState(initial ? String(initial) : "");
  const [saved, setSaved] = useState(initial ? String(initial) : "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty = value.trim() !== saved;
  return (
    <div className="mt-4 space-y-2 border-t border-hairline pt-4">
      <label className="block max-w-[320px]">
        <span className={LABEL}>{t("span.label")}</span>
        <input className={`${INPUT} num`} inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} placeholder="—" />
        <span className="mt-1 block text-[12.5px] text-muted">{t("span.hint")}</span>
      </label>
      <button
        type="button"
        className={saveButtonClass(dirty)}
        disabled={pending || !dirty}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await setSessionSpan({ companyId, productId, max: value });
            if (!r.ok) {
              setError(r.reason);
              return;
            }
            const v = r.max ? String(r.max) : "";
            setValue(v);
            setSaved(v);
          })
        }
      >
        {dirty ? t("span.save") : t("span.saved")}
      </button>
      {error ? <p className="text-[12.5px] text-down">{t(`span.error.${error}` as never)}</p> : null}
    </div>
  );
}
