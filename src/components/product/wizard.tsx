"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { createProduct, findProductByGtin, publishPreflight, searchProductsToSell, updateProduct } from "@/app/actions/products";
import { passportLevel } from "@/lib/products/level";
import { kindSpec } from "@/lib/products/kinds";
import {
  WIZARD_PHASES,
  nextStep,
  phaseOf,
  phaseProgress,
  prevStep,
  stepBlocker,
  stepPosition,
  wizardSteps,
  type WizardOwn,
  type WizardStep,
} from "@/lib/products/wizard";
import { axisFor, kindsForBusiness } from "@/lib/products/kind-order";
import { stockStepApplies } from "@/lib/products/wizard";
import { emptyProduct, productPayload, type ProductFormValues } from "@/lib/products/form-values";
import { LevelMeter } from "@/components/product/level-meter";
import { ProductCardView } from "@/components/product/card-view";
import { PublishPanel, type SimilarRow } from "@/components/product/publish-panel";
import { hasBanned } from "@/lib/products/restrictions";
import { OfferForm, type OfferInitial } from "@/components/offers/offer-form";
import { emptyOfferInitial } from "@/lib/products/offer-defaults";
import { wizardPayState } from "@/app/actions/product-pay-step";
import type { PayStepState } from "@/lib/products/pay-step";
import type { TaxRegime } from "@/lib/tax/vat";
import type { CountryTaxView } from "@/lib/tax/company-tax-read";
import { PolicySummary } from "@/components/policies/summary";
import { POLICY_PRESETS } from "@/lib/policies/presets";
import { policyForNewPassport, policyFromChoice, type PolicyRow } from "@/lib/policies/resolve";
import { createProductFormats, listProductFormats } from "@/app/actions/product-variants";
import { FORMAT_ORDER, isProductFormat } from "@/lib/products/formats";
import { MovementForm } from "@/components/warehouse/movement-form";
import { BarcodeScanButton } from "@/components/barcode/scan-button";
import { AccessSelfBlock } from "@/components/product/access-self";
import {
  AttributesSection,
  SizeChartSection,
  CategoryTiles,
  DocsSection,
  GtinSection,
  INPUT,
  NameSection,
  BrandSection,
  OriginSection,
  RestrictionsSection,
  RubricSection,
  PhotosSection,
  TextSection,
  VideoSection,
  useProductMedia,
} from "@/components/product/sections";
import { AiCheckPanel, AiFindingsProvider, useAiCheck, type StoredAiCheck } from "@/components/product/ai-check";
import { ADMIN_BUTTON, ADMIN_BUTTON_SECONDARY, ADMIN_FILTER_GRID, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";
import { ProductAudioStudio, type StudioChapter } from "@/components/product/audio-studio";
import { loadProductAudio } from "@/app/actions/product-audio";
import { KindTiles } from "@/components/product/kind-tiles";
import { branchTree, findRubricById, rubricFields, type RubricNode } from "@/lib/rubrics/tree";
import { MediaRightsConsent } from "@/components/media/rights-consent";

export type WizardTarget = {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  kind: string;
  category: string;
  photoUrl: string | null;
  ownerName: string | null;
  published: boolean;
  /** Состояние доступа к паспорту (слайс EF): пока не `allow`, шаг цены — это заявка. */
  access?: string;
};

export type WizardShelf = { id: string; name: string; kind: string };

type FoundRow = {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  kind: string;
  category: string;
  photoUrl: string | null;
  ownerName: string | null;
  mine: boolean;
  /**
   * Состояние доступа к этому паспорту (слайс EF): `allow` — подключайся, прочее — нужно
   * разрешение производителя, и тогда шаг цены подменяется заявкой.
   */
  access?: string;
};

/**
 * Мастер создания позиции в один поток (ТЗ WPP, раздел 9), слайс DK.
 *
 * Мастер — порядок, а не форма: ни одного своего поля и ни одного своего правила. Поля
 * он берёт из тех же кусков, что страница паспорта (`sections.tsx`), цену — той же
 * `OfferForm`, приход — той же `MovementForm`, публикацию — той же `PublishPanel`, а
 * порядок шагов считает чистая `lib/products/wizard.ts`.
 */
export function ProductWizard({
  companyId,
  locale,
  companyName,
  companyCategory = null,
  companyIndustry = null,
  shelves,
  perms,
  draft,
  sell,
  offer,
  classOffers,
  slotCount,
  stockQty,
  rubricTree = [],
  policies = [],
  imageAiReady = false,
  imageAiRemaining = 0,
  payStep = false,
  payCurrency = null,
  kindTaxRates = {},
  taxRegime = "UNSPECIFIED",
  countryCode = null,
  rateHint = null,
}: {
  companyId: string;
  locale: string;
  companyName: string;
  /** Вид заведения (BN) и отрасль (BU): по ним мастер решает, что предлагать первым. */
  companyCategory?: string | null;
  companyIndustry?: string | null;
  shelves: WizardShelf[];
  perms: { price: boolean; stock: boolean; classes: boolean };
  /** Возврат в черновик (`?draft=`): паспорт уже заведён, шаги до «Основного» пройдены. */
  draft: (WizardTarget & { values: ProductFormValues }) | null;
  /** «Продаю это» (`?sell=`): паспорт чужой, правим только своё предложение. */
  sell: WizardTarget | null;
  offer: OfferInitial | null;
  classOffers: { productId: string; name: string }[];
  slotCount: number;
  stockQty: number;
  /** Живое дерево справочника рубрик (слайс DX). */
  rubricTree?: RubricNode[];
  /** Живые шаблоны политик предприятия (слайс ES, ТЗ 19.3). */
  policies?: PolicyRow[];
  /**
   * Картинки с ИИ (слайс GL): ключ службы есть и остаток суток. Студия включается
   * только когда черновик паспорта уже заведён — до шага «Основное» править нечего.
   */
  imageAiReady?: boolean;
  imageAiRemaining?: number;
  /** Модуль приёма платежей включён (GS) — у мастера есть шаг «Оплата» (слайс IT). */
  payStep?: boolean;
  /** Валюта, в которой ссылка оплаты предприятия примет платёж: умолчание новой цены. */
  payCurrency?: string | null;
  /** Ставка налога из профиля страны по типу позиции; тип у мастера меняется на ходу. */
  kindTaxRates?: Record<string, number | null>;
  /** Те же налоговые входы, что у формы цены на странице паспорта (слайс DR, HA). */
  taxRegime?: TaxRegime;
  countryCode?: string | null;
  rateHint?: CountryTaxView["rateHint"];
}) {
  const t = useTranslations("cabinetProducts");
  const tp = useTranslations("products");
  const tpol = useTranslations("cabinetPolicies");
  const router = useRouter();

  const target = sell ?? draft;
  const [mode, setMode] = useState<"create" | "sell">(sell ? "sell" : "create");
  const [v, setV] = useState<ProductFormValues>(draft?.values ?? emptyProduct(locale));
  const chosenRubric = findRubricById(rubricTree, v.rubricId);
  const rFields = chosenRubric ? rubricFields(chosenRubric) : [];
  const [passport, setPassport] = useState<{ id: string; slug: string } | null>(
    target ? { id: target.id, slug: target.slug } : null,
  );
  const [sellRow, setSellRow] = useState<WizardTarget | null>(sell);
  /**
   * Чья продукция (слайс FX). В базу не пишется: это свойство пути, а не вещи. Возврат
   * в черновик и «продаю это» отвечают на вопрос сами — переспрашивать там нечего.
   */
  const [own, setOwn] = useState<WizardOwn | null>(sell ? "resale" : draft ? "mine" : null);
  const [step, setStep] = useState<WizardStep>(sell ? "place" : draft ? "desc" : "own");
  /** Главы аудиоверсии (слайс DL): их собирает сервер, своей сборки мастер не заводит. */
  const [audio, setAudio] = useState<StudioChapter[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedMark, setSavedMark] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [offerDone, setOfferDone] = useState(Boolean(offer?.exists));
  /** Состояние приёма платежей (слайс IT): спрашиваем при входе на шаг, после цены. */
  const [payState, setPayState] = useState<PayStepState | null>(null);
  const [pending, start] = useTransition();
  const [showPreview, setShowPreview] = useState(false);
  // Виды занятия (слайс DY): плитки выбора и уже заведённые виды этого паспорта.
  /**
   * Выбор политики (ТЗ 19.3), слайс ES. `auto` — «как в политике предприятия»: тогда
   * выбор **не посылается**, и сервер решает цепочку сам, уже зная категорию (шаг
   * категории идёт после шага политики). `none` — явное «без политики».
   */
  const [policyPick, setPolicyPick] = useState<"auto" | "none" | string>("auto");
  const [policyApplied, setPolicyApplied] = useState(Boolean(draft));
  const [pickedFormats, setPickedFormats] = useState<string[]>([]);
  const [madeFormats, setMadeFormats] = useState<{ format: string; slug: string; id: string }[]>([]);

  // Поиск паспорта на первом шаге.
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<FoundRow[] | null>(null);
  const [duplicateSlug, setDuplicateSlug] = useState<string | null>(null);

  // Последний шаг: готовность к публикации спрашиваем у сервера теми же правилами, что
  // у страницы публикации (слайс DH) — второго правила готовности не заводим.
  const [preflight, setPreflight] = useState<{
    ready: boolean;
    missing: string[];
    similar: SimilarRow[];
    canSign: boolean;
    published: boolean;
    slug: string;
    ai: StoredAiCheck | null;
  } | null>(null);

  // Паспорт у мастера появляется на шаге «Основное», поэтому проверка до него недоступна
  // и говорит это словами (правило BG), а не гаснет молча.
  const ai = useAiCheck(companyId, passport?.id ?? null, null, locale);

  const set = <K extends keyof ProductFormValues>(key: K, value: ProductFormValues[K]) => {
    // Правка поля устаревает прежнюю ИИ-проверку: замечание относилось к другому тексту.
    ai.markStale();
    setV((prev) => ({ ...prev, [key]: value }));
  };
  const { upload, uploadPhotos, uploading, rights, setRights, mediaError } = useProductMedia(companyId, v, set);

  const shownKind = mode === "sell" ? sellRow?.kind ?? "GOODS" : v.kind;
  // Допустимые виды называет направление справочника (слайс DX): плавание онлайн не
  // предлагается вовсе.
  const allowedFormats = (chosenRubric?.formats ?? []).filter(isProductFormat);
  const steps = wizardSteps({
    mode,
    own,
    kind: shownKind,
    canPrice: perms.price,
    canStock: perms.stock && shelves.length > 0,
    canClasses: perms.classes,
    formatsAllowed: allowedFormats,
    // Шаг политики — только когда есть из чего выбирать: один шаблон переключать
    // нечем (правило DY), и цепочку тогда считает сервер.
    policyChoices: policies.length,
    payStep,
  });
  const phases = phaseProgress(steps, step);
  // Студия картинок — только у заведённого черновика: до него паспорта ещё нет, и
  // заданию неоткуда взять название с описанием (правило BI «обманка хуже отказа»).
  const imageAi =
    imageAiReady && passport
      ? { companyId, productId: passport.id, remaining: imageAiRemaining }
      : null;
  const kindOrder = kindsForBusiness(companyCategory, companyIndustry);
  // Пустая товарная ветка (справочник ещё не засеян) — та же группа каталога, что до
  // дерева: экран-обманка с пустыми плитками хуже прежнего выбора (правило BI).
  const rawAxis = axisFor(shownKind);
  const axis = rawAxis === "tree" && branchTree(rubricTree, "GOODS").length === 0 ? "category" : rawAxis;
  // Действующая политика (слайс ES). У «как в политике предприятия» считаем ту же
  // цепочку, что посчитает сервер: шаблон категории → умолчание предприятия. Поэтому
  // человек видит на экране ровно то, что запишется.
  const resolvedPolicy =
    policyPick === "auto"
      ? policyForNewPassport(policies, v.category)
      : policyPick === "none"
        ? policyFromChoice(policies, {})
        : policyPick.startsWith("tpl:")
          ? policyFromChoice(policies, { templateId: policyPick.slice(4) })
          : policyFromChoice(policies, { preset: policyPick.slice(7) });

  /** Что послать `createProduct`: `null` — «решай цепочкой», объект — названный выбор. */
  function policyChoiceArg(): { templateId?: string | null; preset?: string | null } | null {
    if (policyPick === "auto") return null;
    if (policyPick === "none") return {};
    if (policyPick.startsWith("tpl:")) return { templateId: policyPick.slice(4) };
    return { preset: policyPick.slice(7) };
  }

  // Что значит «как в политике предприятия» прямо сейчас: названный шаблон, готовый
  // шаблон или ничего. Молчаливое «авто» не говорит человеку, что именно подставится.
  const autoResolved = policyForNewPassport(policies, v.category);
  const autoNote =
    autoResolved.templateName !== null
      ? t("wizard.policy.autoNamed", { name: autoResolved.templateName })
      : t("wizard.policy.autoNone");

  const position = stepPosition(steps, step);
  const blocker = stepBlocker(step, {
    own,
    kind: mode === "sell" ? "GOODS" : v.kind,
    category: v.category,
    rubricId: v.rubricId,
    photoCount: v.photos.length,
    name: v.name,
    passportId: passport?.id ?? null,
  });
  const companyBase = `/${locale}/cabinet/companies/${companyId}`;

  const level = passportLevel({
    kind: v.kind,
    category: v.category,
    name: v.name,
    description: v.description,
    photoCount: v.photos.length,
    documentCount: v.documents.length,
    usage: v.usage,
    hasOrigin: Boolean(v.manufacturerName.trim() || v.brand.trim()),
    attributes: v.attributes,
    // Новый паспорт подтверждений не имеет: эксперта просит стюард уже у заведённого.
    attestations: 0,
  });

  /** Уход со шага: где нужно — сначала запись, и только после успеха следующий шаг. */
  function go(to: WizardStep | null) {
    if (!to) return;
    setError(null);
    setInfo(null);
    if (to === "finish") {
      setStep(to);
      void loadPreflight();
      return;
    }
    setStep(to);
  }

  /**
   * Переход к заведению своего паспорта: первый шаг создания зависит от того, есть ли
   * из чего выбирать политику, — жёстко вписанный шаг перескакивал бы её (поймано
   * живым прогоном DK).
   */
  function goCreate() {
    setMode("create");
    setError(null);
    setStep(policies.length >= 2 ? "policy" : "kind");
  }

  /**
   * Шаблон заполняет форму **один раз**, на входе в наполнение: к этому шагу уже известна
   * категория (а значит и шаблон категории), а повторное применение затирало бы набранное
   * человеком — «автор меняет только нужное» (ТЗ 19.3).
   */
  useEffect(() => {
    if (step !== "photos" || policyApplied) return;
    const s = resolvedPolicy.settings;
    setPolicyApplied(true);
    if (s.language === undefined && s.warrantyMonths === undefined && s.warrantyTerms === undefined) return;
    setV((prev) => ({
      ...prev,
      ...(s.language === undefined ? {} : { language: s.language }),
      ...(s.warrantyMonths === undefined ? {} : { warrantyMonths: String(s.warrantyMonths) }),
      ...(s.warrantyTerms === undefined ? {} : { warrantyTerms: s.warrantyTerms }),
    }));
  }, [step, policyApplied, resolvedPolicy]);

  // Главы озвучки собирает сервер — той же функцией, что рисует студию на странице
  // паспорта (слайс DL): своей сборки мастер не заводит (урок BX).
  useEffect(() => {
    if (step !== "voice" || !passport) return;
    let alive = true;
    void loadProductAudio(companyId, passport.id).then((r) => {
      if (!alive) return;
      // Отказ — словами: вечное «собираем главы…» и было дефектом живого прогона
      // (правило BG: кнопка и строка не молчат).
      if (r && "ok" in r && r.ok) setAudio(r.chapters as StudioChapter[]);
      else {
        setAudio([]);
        setError(r && "reason" in r ? String(r.reason) : "not_found");
      }
    });
    return () => {
      alive = false;
    };
  }, [step, passport, companyId]);

  // Шаг «Оплата»: состояние считает сервер тем же правилом `buyable`, что карточка товара
  // (FU), — уже зная сохранённую цену. Спрашиваем при каждом входе: цену могли поменять.
  useEffect(() => {
    if (step !== "pay" || !passport) return;
    let alive = true;
    setPayState(null);
    void wizardPayState(companyId, passport.id).then((r) => {
      if (!alive) return;
      if (r.ok) setPayState(r.state);
      else setError(r.reason);
    });
    return () => {
      alive = false;
    };
  }, [step, passport, companyId]);

  // Виды, заведённые раньше (возврат в черновик через `?draft=`): их надо показать, а не
  // предлагать завести второй раз.
  useEffect(() => {
    if (step !== "formats" || !passport) return;
    let alive = true;
    void listProductFormats(companyId, passport.id).then((r) => {
      if (alive && r.ok) setMadeFormats(r.rows);
    });
    return () => {
      alive = false;
    };
  }, [step, passport, companyId]);

  /** Завести выбранные виды. Уже заведённый вид действие пропускает — мастер проходят
   *  частями, и второе нажатие не должно ронять работу. */
  function saveFormats() {
    if (!passport) return;
    setError(null);
    start(async () => {
      const r = await createProductFormats(companyId, passport.id, pickedFormats);
      if (!r.ok) {
        setError(r.reason);
        return;
      }
      const made = await listProductFormats(companyId, passport.id);
      if (made.ok) setMadeFormats(made.rows);
      setSavedMark(true);
    });
  }

  async function loadPreflight(id: string | null = passport?.id ?? null) {
    if (!id) return;
    const r = await publishPreflight(companyId, id, locale);
    if (!r.ok) {
      setError(r.reason);
      return;
    }
    setPreflight({
      ready: r.ready,
      missing: [...r.missing],
      similar: [...r.similar],
      canSign: r.canSign,
      published: r.published,
      slug: r.slug,
      ai: r.ai,
    });
  }

  /**
   * Пишет ли этот шаг в паспорт. До шага «Название» записывать нечего: `createProduct`
   * отверг бы паспорт без имени (`name_required`), и человек встал бы на первых шагах с
   * отказом, которого не заслужил. Фото, набранные раньше имени, уходят в тот же
   * `productPayload` при создании (слайс FX). Как только черновик есть, правка пишется сразу.
   */
  /**
   * Поля паспорта правят только четыре шага. На прочих (озвучка, место, виды,
   * предпросмотр) запись не нужна, а кнопка «Сохранить и продолжить» там была
   * подписью-ложью: шаг ничего не меняет (поймано живым прогоном, правило AI).
   */
  const FIELD_STEPS: WizardStep[] = ["photos", "name", "desc", "attrs"];
  const writes = mode === "create" && FIELD_STEPS.includes(step) && (passport !== null || step === "name");

  /** Шаг «Основное»: здесь черновик и появляется в базе (ТЗ 9: «после этого шага…»). */
  function saveAndNext() {
    const to = nextStep(steps, step);
    if (!writes) {
      go(to);
      return;
    }
    setError(null);
    start(async () => {
      const payload = productPayload(v);
      setSavedMark(false);
      const r = passport
        ? await updateProduct(companyId, passport.id, payload)
        : await createProduct(companyId, payload, policyChoiceArg());
      if (!r.ok) {
        if ("slug" in r && r.slug) setDuplicateSlug(r.slug as string);
        setError(r.reason);
        return;
      }
      if ("id" in r && "slug" in r) {
        const created = { id: r.id as string, slug: r.slug as string };
        setPassport(created);
        setV((prev) => ({ ...prev, id: created.id }));
        router.refresh();
        if (to === "finish") {
          setStep("finish");
          void loadPreflight(created.id);
        } else {
          go(to);
        }
        // Отметка ставится **после** перехода: `go` гасит прежние сообщения шага, и
        // поставленная до него она пропадала — человек не видел, что черновик записан.
        setSavedMark(true);
        return;
      }
      router.refresh();
      go(to);
      setSavedMark(true);
    });
  }

  async function runSearch() {
    setError(null);
    setDuplicateSlug(null);
    const r = await searchProductsToSell(companyId, query);
    if (!r.ok) {
      setError(r.reason);
      return;
    }
    setFound(r.rows);
  }

  /** Код с камеры: нашёлся паспорт — ведём в него, а не заводим второй (правило BB). */
  async function scanned(code: string) {
    setQuery(code);
    const r = await findProductByGtin(code);
    if (!r.ok) {
      setError(r.reason);
      return;
    }
    if (r.product && !r.product.published) {
      setError("gtin_taken_draft");
      return;
    }
    if (r.product) {
      await runSearch();
      return;
    }
    // Свободный код — значит паспорта нет: начинаем новый и подставляем код сразу.
    setMode("create");
    setV((prev) => ({ ...prev, gtin: code }));
    setFound([]);
    // Первый шаг создания — тот, что идёт следом за поиском: жёстко вписанный шаг
    // перескакивал бы политику (поймано живым прогоном DK).
    goCreate();
  }

  /** «Проверить» у штрихкода на шаге «Основное»: тот же вопрос, что в полной форме. */
  async function checkGtinField() {
    setError(null);
    setInfo(null);
    setDuplicateSlug(null);
    const r = await findProductByGtin(v.gtin);
    if (!r.ok) {
      setError(r.reason);
      return;
    }
    if (r.product && !r.product.published) {
      setError("gtin_taken_draft");
      return;
    }
    if (r.product) {
      setDuplicateSlug(r.product.slug);
      return;
    }
    // Свободный код — это ответ, а не тишина: нажавший «Проверить» ждёт слов
    // (поймано живым прогоном; в полной форме этот ответ был с самого начала).
    setInfo("gtin_free");
  }

  function pickForSale(row: FoundRow) {
    setSellRow({ ...row, published: true });
    setPassport({ id: row.id, slug: row.slug });
    setMode("sell");
    setStep(stockStepApplies({
      mode: "sell", own, kind: row.kind, canPrice: perms.price,
      canStock: perms.stock && shelves.length > 0, canClasses: perms.classes,
    }) ? "place" : "offer");
  }

  // Умолчания нового предложения — один набор на мастер и страницу паспорта
  // (`emptyOfferInitial`), и политика заполняет его названными значениями.
  const offerInitial: OfferInitial =
    offer ??
    emptyOfferInitial({
      kind: shownKind,
      policy: resolvedPolicy.settings,
      payCurrency,
      taxPercent: kindTaxRates[shownKind] ?? null,
    });

  const previewName = mode === "sell" ? sellRow?.name ?? "" : v.name;
  const previewKind = shownKind;
  const previewCategory = mode === "sell" ? sellRow?.category ?? "other" : v.category;
  const preview = (
    <div className="space-y-2">
      <div className="text-[11px] uppercase tracking-[0.2em] text-muted">{t("wizard.preview.heading")}</div>
      <div className="max-w-[260px]">
        <ProductCardView
          name={previewName}
          namePlaceholder={t("wizard.preview.namePlaceholder")}
          brand={mode === "sell" ? sellRow?.brand : v.brand || null}
          photoUrl={mode === "sell" ? sellRow?.photoUrl : v.photos[0]?.url ?? null}
          icon={kindSpec(previewKind).icon}
          kindLabel={tp(`kind.${previewKind}`)}
          categoryLabel={tp(`category.${previewCategory}`)}
          hasVideo={mode === "create" && Boolean(v.videoUrl)}
          videoTitle={tp("hasVideo")}
          ownerLine={
            mode === "sell" && sellRow?.ownerName ? tp("byManufacturer", { name: sellRow.ownerName }) : null
          }
        />
      </div>
      <p className="text-[11px] text-muted">{t("wizard.preview.note")}</p>
      {/* На последнем шаге ссылка на страницу паспорта уже стоит своей кнопкой —
          две подписи на один адрес в одном состоянии читаются как два разных места
          (правило AI). */}
      {passport && step !== "finish" ? (
        <Link href={`/${locale}/product/${passport.slug}`} target="_blank" className="text-accent text-[12px]">
          {t("wizard.preview.openPage")}
        </Link>
      ) : null}
    </div>
  );

  return (
    <AiFindingsProvider findings={ai.findings}>
    <div className="space-y-5">
      {/* Четыре этапа вместо десяти кнопок (слайс FX): прогресс показывает, где человек
          сейчас, и не обещает нажатия там, где шаг ещё не готов принять запись. Серые
          кнопки-обманки были главной жалобой — их больше нет. */}
      <div className="space-y-2">
        <div className="flex gap-1.5">
          {WIZARD_PHASES.map((ph) => {
            const current = phaseOf(step) === ph;
            const done = phases[ph] === 100 && !current;
            return (
              <div key={ph} className="min-w-0 flex-1">
                <div className="h-1 overflow-hidden rounded-full bg-hairline">
                  <div
                    className={`h-full rounded-full transition-[width] ${done ? "bg-emerald-500" : "bg-accent"}`}
                    style={{ width: `${done ? 100 : phases[ph]}%` }}
                  />
                </div>
                <div
                  className={`mt-1.5 truncate text-[10.5px] ${current ? "font-semibold" : "text-muted"}`}
                  aria-current={current ? "step" : undefined}
                >
                  {t(`wizard.phase.${ph}`)}
                </div>
              </div>
            );
          })}
        </div>
        {/* Пока не ответили, чьё это, пути ещё нет — и «шаг 1 из 1» читался бы как
            «мастер из одного шага» (поймано живым прогоном). */}
        {own ? (
          <div className="text-[11px] text-muted num">
            {t("wizard.position", { no: position.no, total: position.total })}
          </div>
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="min-w-0 space-y-5">
          {/* Заголовок шага «что это» зависит от оси: «Направление» над плитками групп
              каталога было бы подписью-ложью (правило AI, поймано живым прогоном). */}
          <h2 className="text-[20px] font-semibold tracking-[-0.02em]">
            {step === "category" && axis === "category"
              ? t("wizard.category.title")
              : t(`wizard.step.${step}`)}
          </h2>

          {/* Первый вопрос — чьё это (слайс FX). От ответа зависит весь путь: своему
              производителю поиск чужого паспорта не предлагается вовсе, а продавцу
              чужого он предлагается первым — иначе на один товар заводят второй паспорт. */}
          {step === "own" ? (
            <div className="space-y-4">
              <p className="text-[13px] text-muted">{t("wizard.own.hint")}</p>
              <div className="grid gap-2">
                {(["mine", "resale"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={own === k}
                    onClick={() => {
                      setOwn(k);
                      setError(null);
                    }}
                    className={`${ADMIN_TILE_CHOICE} ${own === k ? "border-accent" : ""}`}
                  >
                    <span className="block text-[14px] font-semibold">{t(`wizard.own.${k}`)}</span>
                    <span className="mt-1 block text-[12px] text-muted leading-snug">
                      {t(`wizard.own.${k}About`)}
                    </span>
                    <span className="mt-2 block text-[11px] uppercase tracking-[0.1em] text-accent">
                      {t(`wizard.own.${k}Next`)}
                    </span>
                  </button>
                ))}
              </div>
              <p className="text-[12px] text-muted">{t("wizard.own.note")}</p>
            </div>
          ) : null}

          {step === "find" ? (
            <div className="space-y-4">
              <p className="text-[13px] text-muted">{t("wizard.find.hint")}</p>
              <div className="flex flex-wrap gap-2">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("wizard.find.placeholder")}
                  className={`${INPUT} flex-1 min-w-[160px]`}
                />
                <BarcodeScanButton onCode={(code) => void scanned(code)} />
                <button type="button" onClick={() => void runSearch()} className={ADMIN_BUTTON_SECONDARY}>
                  {t("wizard.find.search")}
                </button>
              </div>

              {found && found.length === 0 ? <p className="text-[13px] text-muted">{t("wizard.find.nothing")}</p> : null}

              {found && found.length > 0 ? (
                <ul className="space-y-2">
                  {found.map((row) => (
                    <li key={row.id} className="rounded-lg border border-hairline p-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium">{row.name}</div>
                          <div className="text-[11px] text-muted">
                            {tp(`kind.${row.kind}`)} · {tp(`category.${row.category}`)}
                            {row.brand ? ` · ${row.brand}` : ""}
                          </div>
                        </div>
                        {row.mine ? (
                          <Link href={`${companyBase}/products/${row.id}`} className="text-accent text-[13px]">
                            {t("wizard.find.alreadyMine")}
                          </Link>
                        ) : (
                          <button type="button" onClick={() => pickForSale(row)} className={ADMIN_BUTTON_SECONDARY}>
                            {/* Подпись по состоянию: у «только авторизованных дилеров»
                                просить нечем, и «попросить разрешение» там было бы
                                подписью-ложью (поймано живым прогоном EF). */}
                            {row.access === "deny"
                              ? t("wizard.find.dealersOnly")
                              : row.access && row.access !== "allow"
                                ? t("wizard.find.askAccess")
                                : t("wizard.find.sellThis")}
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}

              <div className="rounded-lg border border-hairline p-3 space-y-2">
                <p className="text-[13px]">{t("wizard.find.createHint")}</p>
                <button
                  type="button"
                  onClick={goCreate}
                  className={ADMIN_BUTTON}
                >
                  {t("wizard.find.createNew")}
                </button>
              </div>
            </div>
          ) : null}

          {/* Выбор политик (ТЗ WPP 19.3), слайс ES. Плитки, а не ряд подчёркнутых слов:
              правило вида одно на кабинет (AN), и своего под этот шаг не заводим. */}
          {step === "policy" ? (
            <div className="space-y-4">
              <p className="text-[13px] text-muted">{t("wizard.policy.hint")}</p>
              <div className={ADMIN_FILTER_GRID}>
                {[
                  { key: "auto", label: t("wizard.policy.auto"), note: autoNote },
                  ...policies.map((row) => ({
                    key: `tpl:${row.id}`,
                    // Своё имя шаблона — слова продавца, и машинно они не переводятся.
                    label: row.name,
                    note: t("wizard.policy.own"),
                  })),
                  ...POLICY_PRESETS.map((key) => ({
                    key: `preset:${key}`,
                    label: tpol(`preset.${key}.name`),
                    note: tpol(`preset.${key}.hint`),
                  })),
                  { key: "none", label: t("wizard.policy.none"), note: t("wizard.policy.noneHint") },
                ].map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setPolicyPick(opt.key as typeof policyPick)}
                    aria-pressed={policyPick === opt.key}
                    className={`${ADMIN_TILE_CHOICE} ${policyPick === opt.key ? "border-accent" : ""}`}
                  >
                    <span className="text-[13px] font-semibold">{opt.label}</span>
                    <span className="mt-1 block text-[11px] text-muted">{opt.note}</span>
                  </button>
                ))}
              </div>
              <div className="rounded-md border border-hairline p-3">
                <div className="mb-2 text-[11px] uppercase tracking-[0.2em] text-muted">
                  {t("wizard.policy.fills")}
                </div>
                <PolicySummary settings={resolvedPolicy.settings} empty={t("wizard.policy.fillsEmpty")} />
              </div>
              <p className="text-[11px] text-muted">{t("wizard.policy.note")}</p>
            </div>
          ) : null}

          {/* «Что вы заводите», а не «тип позиции» (слайс FX): первыми стоит то, что
              бывает у этого рода занятий, остальное — за строкой «другое». Сам реестр
              типов не меняется: это порядок, а не калитка. */}
          {step === "kind" ? (
            <div className="space-y-4">
              <p className="text-[13px] text-muted">
                {t("wizard.kind.hint", { business: companyName })}
              </p>
              <KindTiles value={v.kind} onChange={(kind) => set("kind", kind)} only={kindOrder.first} />
              <details open={(kindOrder.rest as readonly string[]).includes(v.kind)} className="rounded-[18px] border border-hairline p-3">
                <summary className="cursor-pointer text-[13px] text-muted">
                  {t("wizard.kind.more", { count: kindOrder.rest.length })}
                </summary>
                <div className="mt-3">
                  <KindTiles value={v.kind} onChange={(kind) => set("kind", kind)} only={kindOrder.rest} />
                </div>
              </details>
              <p className="text-[12px] text-muted">{t("wizard.kind.note")}</p>
            </div>
          ) : null}

          {/* Одна ось на экране (слайс FX). У занятия и абонемента — направление
              справочника, у прочего — группа каталога. Две оси подряд и были жалобой:
              продуктовой лавке йога с боксом не нужны ни одной строкой, а у занятия
              группа подставляется сама (`Rubric.categoryKey`). */}
          {step === "category" ? (
            <div className="space-y-4">
              <p className="text-[13px] text-muted">
                {axis === "direction"
                  ? t("wizard.category.directionHint")
                  : axis === "tree"
                    ? t("wizard.category.treeHint")
                    : t("wizard.category.hint")}
              </p>
              {axis === "tree" ? (
                <RubricSection
                  v={v}
                  set={set}
                  tree={rubricTree}
                  locale={locale}
                  companyId={companyId}
                  compact
                  fallback={<CategoryTiles v={v} set={set} />}
                />
              ) : axis === "direction" ? (
                <>
                  <RubricSection v={v} set={set} tree={rubricTree} locale={locale} companyId={companyId} compact />
                  {v.rubricId ? <p className="text-[12px] text-muted">{t("wizard.category.autoGroup")}</p> : null}
                </>
              ) : (
                <>
                  <CategoryTiles v={v} set={set} />
                  <p className="text-[12px] text-muted">{t("wizard.category.noDirections")}</p>
                </>
              )}
            </div>
          ) : null}

          {/* Сначала показать (слайс FX): фото делают телефоном у полки, это самое
              лёгкое действие и оно же обложка уровня L1. */}
          {step === "photos" ? (
            <div className="space-y-5">
              <p className="text-[13px] text-muted">{t("wizard.photos.hint")}</p>
              <MediaRightsConsent checked={rights} onChange={setRights} disabled={uploading} />
              <PhotosSection v={v} set={set} upload={upload} uploadPhotos={uploadPhotos} rights={rights} imageAi={imageAi} />
              <VideoSection v={v} set={set} upload={upload} rights={rights} />
            </div>
          ) : null}

          {/* Потом назвать. Здесь же появляется строка паспорта: `createProduct` отверг
              бы его без имени. Группы ограничений (EH) спрашиваются рядом — запрещённая
              группа держит публикацию, и узнать об этом надо до набора всего паспорта. */}
          {step === "name" ? (
            <div className="space-y-5">
              <p className="text-[13px] text-muted">{t("wizard.name.hint")}</p>
              <NameSection v={v} set={set} />
              <BrandSection v={v} set={set} />
              <GtinSection v={v} set={set} onCheck={() => void checkGtinField()} duplicateSlug={duplicateSlug} locale={locale} />
              <RestrictionsSection v={v} set={set} />
            </div>
          ) : null}

          {/* Потом объяснить. ИИ-проверка здесь, а не раньше: до описания ей нечего
              читать (ТЗ 13.1 проверяет смысл, а не наличие названия). */}
          {step === "desc" ? (
            <div className="space-y-5">
              <p className="text-[13px] text-muted">{t("wizard.desc.hint")}</p>
              <LevelMeter result={level} />
              <AiCheckPanel ai={ai} />
              <TextSection v={v} set={set} field="description" rows={5} />
              <TextSection v={v} set={set} field="usage" rows={3} />
              <TextSection v={v} set={set} field="ingredients" rows={3} />
            </div>
          ) : null}

          {step === "attrs" ? (
            <div className="space-y-5">
              <p className="text-[13px] text-muted">{t("wizard.attrs.hint")}</p>
              <AttributesSection v={v} set={set} rubricFields={rFields} />
              <SizeChartSection v={v} set={set} />
              {/* Происхождение (ТЗ WPP 5, слайс FE) — рядом с характеристиками: до
                  описания вещи маршрут её материалов спрашивать рано. */}
              <OriginSection v={v} set={set} />
              <MediaRightsConsent checked={rights} onChange={setRights} disabled={uploading} />
              <DocsSection v={v} set={set} upload={upload} rights={rights} />
              <LevelMeter result={level} />
            </div>
          ) : null}

          {/* Озвучка (слайс DL) — после описания: читать ей нечего, пока текста нет.
              Шаг необязательный, и это сказано словами, а не оставлено на догадку. */}
          {step === "voice" && passport ? (
            <div className="space-y-4">
              <p className="text-[13px] text-muted">{t("wizard.voice.hint")}</p>
              {audio === null ? (
                <p className="text-[13px] text-muted">{t("wizard.voice.loading")}</p>
              ) : audio.length === 0 ? (
                <p className="text-[13px] text-muted">{t("wizard.voice.nothing")}</p>
              ) : (
                <ProductAudioStudio
                  companyId={companyId}
                  productId={passport.id}
                  language={v.language}
                  chapters={audio}
                />
              )}
            </div>
          ) : null}

          {step === "formats" && passport ? (
            <div className="space-y-4">
              <p className="text-[13px] text-muted">{t("wizard.formats.hint")}</p>
              <div className="grid grid-cols-1 gap-2">
                {FORMAT_ORDER.filter((f) => allowedFormats.includes(f)).map((f) => {
                  const on = pickedFormats.includes(f) || madeFormats.some((m) => m.format === f);
                  const made = madeFormats.find((m) => m.format === f);
                  return (
                    <button
                      key={f}
                      type="button"
                      onClick={() => {
                        if (made) return;
                        setError(null);
                        setPickedFormats((prev) =>
                          prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f],
                        );
                      }}
                      className={`${ADMIN_TILE_CHOICE} ${on ? "border-accent" : ""}`}
                    >
                      <span className="block text-[14px] font-semibold">{tp(`format.${f}`)}</span>
                      <span className="block text-[12px] text-muted">{tp(`formatHint.${f}`)}</span>
                      {made ? (
                        <span className="mt-1 block text-[11px] text-accent">{t("wizard.formats.ready")}</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={saveFormats}
                disabled={pending || pickedFormats.length === 0}
                className={ADMIN_BUTTON}
              >
                {t("wizard.formats.save")}
              </button>
              {pickedFormats.length === 0 && madeFormats.length === 0 ? (
                <p className="text-[12px] text-muted">{t("wizard.formats.pickOne")}</p>
              ) : null}
              {madeFormats.length > 0 ? (
                <div className="space-y-2">
                  <p className="text-[13px]">{t("wizard.formats.tabsHint")}</p>
                  {madeFormats.map((m) => (
                    <Link
                      key={m.id}
                      href={`${companyBase}/products/${m.id}`}
                      className={`${ADMIN_BUTTON_SECONDARY} block`}
                    >
                      {t("wizard.formats.toTab", { name: tp(`format.${m.format}`) })}
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Разрешение производителя (слайс EF): пока его нет, вместо формы цены стоит
              заявка — иначе человек заполнил бы форму, которую действие отвергнет. */}
          {step === "offer" && passport && sellRow?.access && sellRow.access !== "allow" ? (
            <div className="space-y-4">
              <AccessSelfBlock
                companyId={companyId}
                productId={passport.id}
                state={sellRow.access as never}
                conditions={null}
                decisionReason={null}
                revokeReason={null}
              />
            </div>
          ) : null}

          {step === "offer" && passport && !(sellRow?.access && sellRow.access !== "allow") ? (
            <div className="space-y-4">
              <p className="text-[13px] text-muted">{t("wizard.offer.hint")}</p>
              {/* Та же форма, что на странице паспорта; «дальше» мастер делает сам, как
                  только цена сохранена (иначе человек ушёл бы, ничего не записав). */}
              <OfferForm
                companyId={companyId}
                productId={passport.id}
                productKind={shownKind}
                classOffers={classOffers}
                taxRegime={taxRegime}
                countryCode={countryCode}
                rateHint={rateHint}
                taxSuggested={offer ? null : (kindTaxRates[shownKind] ?? null)}
                initial={offerInitial}
                onSaved={() => {
                  setOfferDone(true);
                  go(nextStep(steps, "offer"));
                }}
              />
            </div>
          ) : null}

          {step === "pay" && passport ? (
            <PayStepView
              state={payState}
              companyBase={companyBase}
              onBackToPrice={() => go("offer")}
            />
          ) : null}

          {step === "place" && passport ? (
            <div className="space-y-4">
              {kindSpec(shownKind).meter === "pieces" ? (
                <>
                  <p className="text-[13px] text-muted">{t("wizard.place.piecesHint")}</p>
                  {stockQty !== 0 ? (
                    <p className="text-[13px] num">{t("wizard.place.current", { qty: stockQty })}</p>
                  ) : null}
                  <MovementForm
                    companyId={companyId}
                    warehouses={shelves}
                    products={[{ id: passport.id, name: v.name || sellRow?.name || "—" }]}
                    fixedKind="RECEIPT"
                    // Умолчание — полка, а не оптовый склад: шаг обещает «будет в
                    // наличии», а приход на склад покупателю ничего не обещает —
                    // в наличии считаются только полки (правило BC). Поймано живым
                    // прогоном: по порядку выборки первым стоял оптовый склад.
                    defaultWarehouseId={(shelves.find((w) => w.kind === "SHELF") ?? shelves[0])?.id}
                  />
                </>
              ) : (
                <>
                  <p className="text-[13px] text-muted">{t("wizard.place.slotsHint")}</p>
                  <p className="text-[13px] num">{t("wizard.place.slotCount", { count: slotCount })}</p>
                  <Link href={`${companyBase}/classes`} className={ADMIN_BUTTON_SECONDARY}>
                    {t("wizard.place.toSchedule")}
                  </Link>
                </>
              )}
            </div>
          ) : null}

          {/* Проверка отделена от подписи (слайс FX): одним экраном это читалось как
              «подпишите то, что внизу». Здесь карточка глазами покупателя, уровень
              полноты и проверка ИИ — и ни одного действия, кроме «дальше». */}
          {step === "check" && passport ? (
            <div className="space-y-4">
              <p className="text-[13px] text-muted">{t("wizard.check.hint")}</p>
              <div className="max-w-[260px]">{preview}</div>
              <LevelMeter result={level} />
              <AiCheckPanel ai={ai} />
              {/* Какая политика применилась: шага выбора у большинства нет вовсе, и
                  молчание о ней читалось бы как «ничего не подставилось». */}
              <p className="text-[12px] text-muted">{autoNote}</p>
            </div>
          ) : null}

          {step === "finish" && passport ? (
            <div className="space-y-4">
              {preflight === null ? (
                <p className="text-[13px] text-muted">{t("wizard.finish.loading")}</p>
              ) : preflight.published ? (
                <div className="space-y-3">
                  <p className="text-sm">{t("wizard.finish.publishedHint")}</p>
                  <div className="flex flex-wrap gap-2">
                    <Link href={`/${locale}/product/${preflight.slug}`} className={ADMIN_BUTTON}>
                      {t("wizard.finish.viewAsBuyer")}
                    </Link>
                    <Link href={`${companyBase}/products/${passport.id}`} className={ADMIN_BUTTON_SECONDARY}>
                      {t("wizard.finish.toPassport")}
                    </Link>
                    {own === "mine" ? (
                      <Link href={`/${locale}/product/${preflight.slug}/claim`} className={ADMIN_BUTTON_SECONDARY}>
                        {t("wizard.finish.claim")}
                      </Link>
                    ) : null}
                  </div>
                </div>
              ) : (
                <>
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
                    bannedGroup={hasBanned(v.restrictions)}
                  />
                  {/* Своя продукция (слайс FX): заявку производителя не подаём молча —
                      она просит номер товарного знака, ведомство и адрес реестра (FC),
                      и пустая заявка у модератора это работа, которой он не заслужил. */}
                  {own === "mine" ? (
                    <div className="rounded-[18px] border border-hairline p-3 space-y-2">
                      <p className="text-[13px]">{t("wizard.finish.claimHint")}</p>
                      <Link
                        href={`/${locale}/product/${preflight.slug}/claim`}
                        className={`${ADMIN_BUTTON_SECONDARY} block`}
                      >
                        {t("wizard.finish.claim")}
                      </Link>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ) : null}

          {error ? <p className="text-red-500 text-[13px]">{t(`error.${error}`)}</p> : null}
          {mediaError ? <p className="text-red-500 text-[13px]">{t(`error.${mediaError}`)}</p> : null}
          {info ? <p className="text-accent text-[13px]">{t(`info.${info}`)}</p> : null}
          {savedMark ? <p className="text-accent text-[13px]">{t("wizard.draftSaved")}</p> : null}

          {/* Кнопки шага. Первый шаг ведут свои кнопки («Продаю это» / «Создать новый»),
              последний — подпись публикации: лишняя «Дальше» там обещала бы шаг, которого
              нет. */}
          {step !== "find" && step !== "finish" ? (
            <div className="flex flex-wrap gap-2 pt-2">
              {prevStep(steps, step) ? (
                <button type="button" onClick={() => go(prevStep(steps, step))} className={ADMIN_BUTTON_SECONDARY}>
                  {t("wizard.back")}
                </button>
              ) : null}
              <button
                type="button"
                onClick={step === "offer" || !writes ? () => go(nextStep(steps, step)) : saveAndNext}
                disabled={pending || uploading || Boolean(blocker)}
                className={ADMIN_BUTTON}
              >
                {pending
                  ? t("saving")
                  : step === "pay"
                    ? // «Без оплаты» — та самая вторая кнопка выбора из ТЗ: «Подключить»
                      // ведёт на экран приёма платежей, эта — дальше, ничего не записав.
                      payState && (payState.kind === "none" || payState.kind === "hidden" || payState.kind === "blocked")
                      ? t("wizard.pay.without")
                      : t("wizard.next")
                    : step === "offer"
                    ? // «Пропустить» у шага, где цена уже сохранена, было бы подписью-ложью
                      // (находка живого прогона BF у кнопки возврата задачи).
                      offerDone
                      ? t("wizard.next")
                      : t("wizard.skip")
                    : writes
                      ? t("wizard.saveNext")
                      : t("wizard.next")}
              </button>
            </div>
          ) : null}

          {blocker ? <p className="text-[12px] text-muted">{t(`wizard.blocked.${blocker}`)}</p> : null}

          {/* Пропуск там, где шаг не обязателен. Фото обязательно для публикации, но
              запирать им человека нельзя: он доснимет позже, а чего не хватает, скажет
              шаг проверки (правило BK — молчаливого обрезания не бывает). */}
          {(step === "photos" || step === "voice") && nextStep(steps, step) ? (
            <button
              type="button"
              onClick={() => go(nextStep(steps, step))}
              disabled={pending || uploading}
              className="block w-full pt-1 text-[12.5px] text-muted underline"
            >
              {t(`wizard.skipStep.${step}`)}
            </button>
          ) : null}
        </div>

        {/* Предпросмотр: на компьютере стоит рядом, на телефоне открывается кнопкой — так
            в ТЗ, и иначе он съедал бы экран, на котором заполняют поля. */}
        <aside className="hidden lg:block">
          <div className="sticky top-6">{preview}</div>
        </aside>
        <div className="lg:hidden">
          <button type="button" onClick={() => setShowPreview((s) => !s)} className={ADMIN_BUTTON_SECONDARY}>
            {showPreview ? t("wizard.preview.hide") : t("wizard.preview.show")}
          </button>
          {showPreview ? <div className="mt-3">{preview}</div> : null}
        </div>
      </div>

      <p className="text-[11px] text-muted">{t("wizard.companyNote", { company: companyName })}</p>
    </div>
    </AiFindingsProvider>
  );
}

/**
 * Шаг «Оплата» (слайс IT, ТЗ «Путь продавца», шаг 4). Показывает, что будет с кнопкой
 * «Купить», и ведёт туда, где это решается: ссылку ставит владелец на экране приёма
 * платежей (CP), валюту цены — шаг цены. Своих полей у шага нет.
 */
function PayStepView({
  state,
  companyBase,
  onBackToPrice,
}: {
  state: PayStepState | null;
  companyBase: string;
  onBackToPrice: () => void;
}) {
  const t = useTranslations("cabinetProducts");
  if (state === null) return <p className="text-[13px] text-muted">{t("wizard.pay.loading")}</p>;
  const connect = (
    <Link href={`${companyBase}/payments`} className={`${ADMIN_BUTTON} block`}>
      {t("wizard.pay.connect")}
    </Link>
  );
  return (
    <div className="space-y-3">
      <p className="text-[13px] text-muted">{t("wizard.pay.hint")}</p>
      {state.kind === "ready" ? (
        <div className="rounded-[18px] border border-hairline p-3 space-y-1">
          <p className="text-sm font-semibold">{t("wizard.pay.readyTitle")}</p>
          <p className="text-[13px]">{t("wizard.pay.ready", { merchant: state.merchant, unit: state.linkUnit })}</p>
        </div>
      ) : null}
      {state.kind === "no_offer" ? (
        <div className="rounded-[18px] border border-hairline p-3 space-y-1">
          <p className="text-sm font-semibold">{t("wizard.pay.readyTitle")}</p>
          <p className="text-[13px]">{t("wizard.pay.noOffer", { merchant: state.merchant, unit: state.linkUnit })}</p>
        </div>
      ) : null}
      {state.kind === "no_public_price" ? (
        <div className="rounded-[18px] border border-hairline p-3 space-y-1">
          <p className="text-sm font-semibold">{t("wizard.pay.readyTitle")}</p>
          <p className="text-[13px]">{t("wizard.pay.noPublicPrice")}</p>
        </div>
      ) : null}
      {state.kind === "mismatch" ? (
        <div className="rounded-[18px] border border-danger/40 p-3 space-y-2">
          <p className="text-[13px]">
            {t("wizard.pay.mismatch", { offer: state.offerUnit, unit: state.linkUnit })}
          </p>
          <button type="button" onClick={onBackToPrice} className={`${ADMIN_BUTTON_SECONDARY} block w-full`}>
            {t("wizard.pay.toPrice")}
          </button>
        </div>
      ) : null}
      {state.kind === "none" ? (
        <div className="rounded-[18px] border border-hairline p-3 space-y-2">
          <p className="text-[13px]">{t("wizard.pay.none")}</p>
          {state.canConnect ? connect : <p className="text-[12px] text-muted">{t("wizard.pay.ownerOnly")}</p>}
        </div>
      ) : null}
      {state.kind === "hidden" ? (
        <div className="rounded-[18px] border border-hairline p-3 space-y-2">
          <p className="text-[13px]">{t("wizard.pay.hidden", { merchant: state.merchant })}</p>
          {state.canConnect ? (
            <Link href={`${companyBase}/payments`} className={`${ADMIN_BUTTON} block`}>
              {t("wizard.pay.check")}
            </Link>
          ) : (
            <p className="text-[12px] text-muted">{t("wizard.pay.ownerOnly")}</p>
          )}
        </div>
      ) : null}
      {state.kind === "blocked" ? (
        <div className="rounded-[18px] border border-hairline p-3 space-y-2">
          <p className="text-[13px]">{t("wizard.pay.blockedKyb")}</p>
          <Link href={companyBase} className={`${ADMIN_BUTTON_SECONDARY} block`}>
            {t("wizard.pay.toKyb")}
          </Link>
        </div>
      ) : null}
      <p className="text-[11.5px] text-muted">{t("wizard.pay.cashNote")}</p>
    </div>
  );
}
