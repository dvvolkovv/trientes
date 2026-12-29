"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { createProduct, findProductByGtin, updateProduct } from "@/app/actions/products";
import { passportLevel } from "@/lib/products/level";
import { LevelMeter } from "@/components/product/level-meter";
import {
  AttributesSection,
  SizeChartSection,
  DocsSection,
  BrandLinksSection,
  CustomsSection,
  GtinSection,
  KindSection,
  NameSection,
  BrandSection,
  OriginSection,
  RestrictionsSection,
  WarrantySection,
  ReferralSection,
  RubricSection,
  PhotosSection,
  TextSection,
  VideoSection,
  useProductMedia,
} from "@/components/product/sections";
import { AiCheckPanel, AiFindingsProvider, useAiCheck, type StoredAiCheck } from "@/components/product/ai-check";
import { productPayload, type ProductFormValues } from "@/lib/products/form-values";
import { findRubricById, rubricFields, type RubricNode } from "@/lib/rubrics/tree";
import { MediaRightsConsent } from "@/components/media/rights-consent";

export type { ProductFormValues };

/**
 * Форма паспорта: она же заведение, она же правка — иначе две формы разошлись бы полями.
 * У паспорта с чужим хозяином сохранение уходит предложением правки, и об этом сказано
 * словами до нажатия, а не после.
 *
 * Сами поля живут в `sections.tsx`: их рисует и мастер создания (слайс DK), и разметка у
 * них обязана быть одна.
 */
export function ProductForm({
  companyId,
  locale,
  initial,
  mode,
  willPropose,
  published,
  attestations = 0,
  aiCheck = null,
  rubricTree = [],
  memberBlocks = null,
  imageAi = null,
}: {
  companyId: string;
  locale: string;
  initial: ProductFormValues;
  mode: "create" | "edit";
  willPropose: boolean;
  /** Опубликован ли паспорт: черновик не выбрасывает автора на публичную страницу. */
  published: boolean;
  /** Живые подтверждения экспертов (слайс FD): их число даёт L4. */
  attestations?: number;
  /** Последняя ИИ-проверка из базы (слайс DQ): страница её не заказывает, а читает. */
  aiCheck?: StoredAiCheck | null;
  /** Живое дерево справочника рубрик (слайс DX). Пусто — куска рубрики нет вовсе. */
  rubricTree?: RubricNode[];
  /**
   * Картинки с ИИ (слайс GL): `null` — ключа службы нет, и кнопок студии нет вовсе.
   * Остаток суток приходит с сервера: считать его в браузере нечем.
   */
  imageAi?: { companyId: string; productId: string; remaining: number } | null;
  /**
   * Блоки, открытые участнику паспорта (слайс ED). `null` — правит стюард, все поля его.
   * Поля чужих блоков показываются **только для чтения**: они нужны участнику как
   * контекст, а активное поле, правка которого отвергается, — обманка (правило BI).
   */
  memberBlocks?: string[] | null;
}) {
  const t = useTranslations("cabinetProducts");
  const tb = useTranslations("cabinetProducts.blocks");
  const router = useRouter();
  const [v, setV] = useState<ProductFormValues>(initial);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [duplicateSlug, setDuplicateSlug] = useState<string | null>(null);
  /** Блоки, в которые участнику правка не разрешена: их названия идут в текст отказа. */
  const [blockedBlocks, setBlockedBlocks] = useState<string[]>([]);
  const [pending, start] = useTransition();

  const ai = useAiCheck(companyId, initial.id ?? null, aiCheck, locale);

  const set = <K extends keyof ProductFormValues>(key: K, value: ProductFormValues[K]) => {
    // Правка поля устаревает прежний результат проверки: замечание относилось к другому
    // тексту, и молчаливое «проверено» было бы неправдой (приём отпечатка DL).
    ai.markStale();
    setV((prev) => ({ ...prev, [key]: value }));
  };

  const { upload, uploadPhotos, uploading, rights, setRights, mediaError } = useProductMedia(companyId, v, set);

  // Шаблон выбранного направления: он сильнее категории, и считается в браузере по тому
  // же чистому правилу, которым сервер проверяет присланные значения.
  const chosenRubric = findRubricById(rubricTree, v.rubricId);
  const rFields = chosenRubric ? rubricFields(chosenRubric) : [];

  /**
   * Уровень считается на каждый набранный знак: человек должен видеть, что именно
   * поднимает карточку, пока он её заполняет, а не после сохранения.
   */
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
    attestations,
  });

  const [queuedBlocks, setQueuedBlocks] = useState<string[]>([]);

  /** Сначала штрихкод: нашёлся паспорт — ведём в него, а не заводим второй. */
  async function checkGtin(raw: string = v.gtin) {
    setError(null);
    setDuplicateSlug(null);
    const r = await findProductByGtin(raw);
    if (!r.ok) {
      setError(r.reason);
      return;
    }
    if (r.product) {
      setInfo(null);
      // Код держит и чужой черновик (`gtin @unique` глобален), но его страницы этот
      // продавец не увидит — значит и ссылки быть не должно (решение DH).
      if (!r.product.published) {
        setError("gtin_taken_draft");
        return;
      }
      setDuplicateSlug(r.product.slug);
      return;
    }
    setInfo("gtin_free");
  }

  function save() {
    setError(null);
    setInfo(null);
    setDuplicateSlug(null);
    setBlockedBlocks([]);
    setQueuedBlocks([]);
    start(async () => {
      const payload = productPayload(v);
      const r = mode === "create" ? await createProduct(companyId, payload) : await updateProduct(companyId, v.id!, payload);
      if (r.ok) {
        if ("kind" in r && r.kind === "revision") {
          setInfo("proposed");
          router.refresh();
          return;
        }
        // Правка блока под согласованием уехала заявкой (слайс EE). Говорим это **сразу
        // и числом**: «сохранено» там, где половина полей ушла модератору, читалось бы
        // как «записали всё» (правило BK о молчаливом обрезании).
        const queued = "queued" in r && Array.isArray(r.queued) ? (r.queued as { block: string }[]) : [];
        if (queued.length > 0) {
          setQueuedBlocks(queued.map((q) => q.block));
          setInfo(("changed" in r ? Number(r.changed) : 0) > 0 ? "queued_partial" : "queued");
          router.refresh();
          return;
        }
        // Заведённый паспорт — черновик, и публичной страницы у него нет: ведём туда,
        // где его дозаполняют и откуда публикуют (слайс DH). Прежде человека выбрасывало
        // на страницу покупателя, где править нечем.
        const id = "id" in r ? (r.id as string) : v.id;
        if (mode === "create" && id) {
          router.push(`/${locale}/cabinet/companies/${companyId}/products/${id}`);
          router.refresh();
          return;
        }
        const slug = "slug" in r ? (r.slug as string) : null;
        if (!published) {
          setInfo("saved");
          router.refresh();
          return;
        }
        router.push(slug ? `/${locale}/product/${slug}` : `/${locale}/cabinet/companies/${companyId}/products`);
        router.refresh();
        return;
      }
      if ("slug" in r && r.slug) setDuplicateSlug(r.slug as string);
      // Отказ по блокам называет блоки словами: без подстановки на экране оставались
      // фигурные скобки (поймано живым прогоном ED).
      setBlockedBlocks("blocks" in r && Array.isArray(r.blocks) ? (r.blocks as string[]) : []);
      setError(r.reason);
    });
  }

  const shown = error ?? mediaError;
  /** Открыт ли блок этому человеку: у стюарда открыты все. */
  const opened = (block: string) => !memberBlocks || memberBlocks.includes(block);

  return (
    <AiFindingsProvider findings={ai.findings}>
      <div className="space-y-5 max-w-[720px]">
      {willPropose ? <p className="text-sm text-muted border border-hairline rounded-md p-3">{t("willPropose")}</p> : null}
      {memberBlocks ? (
        <p className="text-sm text-muted border border-hairline rounded-md p-3">
          {t("members.formNote", {
            blocks: memberBlocks.map((b) => t(`blocks.${b}`)).join(" · "),
          })}
        </p>
      ) : null}

      <LevelMeter result={level} />

      <AiCheckPanel ai={ai} />

      {/* Блок закрыт участнику — `fieldset disabled` гасит все поля внутри разом, и
          второго правила вида заводить не нужно. */}
      <Block open={opened("general")}>
        <KindSection v={v} set={set} />
        <GtinSection v={v} set={set} onCheck={(raw) => void checkGtin(raw)} duplicateSlug={duplicateSlug} locale={locale} />
        <NameSection v={v} set={set} />
        <RubricSection v={v} set={set} tree={rubricTree} locale={locale} companyId={companyId} />
        {/* Категория спрашивается, только когда рубрика не выбрана: у направления она своя
            и подставляется сервером — ось каталога не раздваивается (слайс DX). */}
        <BrandSection v={v} set={set} withCategory={!v.rubricId} />
        {/* Группы ограничений (слайс EH) — в блоке «Основное»: это утверждение о сути
            вещи, а не о её описании или кадрах. */}
        <RestrictionsSection v={v} set={set} />
        {/* Гарантия производителя (ТЗ WPP 12.6, слайс EJ) — блок «Основное». */}
        <WarrantySection v={v} set={set} />
        <CustomsSection v={v} set={set} />
        {/* Ссылки бренда (ТЗ WPP 23.2, слайс ET) — блок «Основное». */}
        <BrandLinksSection v={v} set={set} />
        {/* Ставка рекомендателю (слайс GI) — умолчание для всех продавцов этой вещи. */}
        <ReferralSection v={v} set={set} />
      </Block>
      <Block open={opened("description")}>
        <TextSection v={v} set={set} field="description" rows={5} />
        <TextSection v={v} set={set} field="usage" rows={3} />
        <TextSection v={v} set={set} field="ingredients" rows={3} />
      </Block>
      <Block open={opened("attributes")}>
        <AttributesSection v={v} set={set} rubricFields={rFields} />
        <SizeChartSection v={v} set={set} />
      </Block>
      {/* Происхождение (ТЗ WPP 5, слайс FE) — свой блок прав: его заполняют
          производитель и логист, а не создатель карточки. */}
      <Block open={opened("origin")}>
        <OriginSection v={v} set={set} />
      </Block>
      <Block open={opened("media")}>
        {/* Согласие на права — одно на форму (слайс EK): без него поля выбора файла
            погашены, и маршрут загрузки отвечает `rights_required`. */}
        <MediaRightsConsent checked={rights} onChange={setRights} disabled={uploading} />
        <PhotosSection v={v} set={set} upload={upload} uploadPhotos={uploadPhotos} rights={rights} imageAi={imageAi} />
        <VideoSection v={v} set={set} upload={upload} rights={rights} />
      </Block>
      <Block open={opened("documents")}>
        <MediaRightsConsent checked={rights} onChange={setRights} disabled={uploading} />
        <DocsSection v={v} set={set} upload={upload} rights={rights} />
      </Block>

      {shown ? (
        <p className="text-red-500 text-[13px]">
          {shown === "blocks_forbidden"
            ? t("error.blocks_forbidden", { blocks: blockedBlocks.map((b) => t(`blocks.${b}`)).join(" · ") })
            : t(`error.${shown}`)}
        </p>
      ) : null}
      {info ? (
        <p className="text-accent text-[13px]">
          {info === "queued" || info === "queued_partial"
            ? t(`info.${info}`, { blocks: queuedBlocks.map((b) => tb(b)).join(" · ") })
            : t(`info.${info}`)}
        </p>
      ) : null}

      <button
        type="button"
        onClick={save}
        disabled={pending || uploading}
        className="w-full h-12 rounded-md bg-accent text-accent-foreground text-sm font-medium disabled:opacity-50"
      >
        {pending ? t("saving") : willPropose ? t("propose") : t("save")}
        </button>
      </div>
    </AiFindingsProvider>
  );
}

/** Группа полей одного блока паспорта. Закрытая — только для чтения. */
function Block({ open, children }: { open: boolean; children: React.ReactNode }) {
  if (open) return <div className="space-y-5">{children}</div>;
  return (
    <fieldset disabled className="space-y-5 opacity-60">
      {children}
    </fieldset>
  );
}
