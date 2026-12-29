"use client";

import { useState, type ReactNode } from "react";
import { FilePicker } from "@/components/common/file-picker";
import { useLocale, useTranslations } from "next-intl";
import { PRODUCT_CATEGORIES } from "@/lib/products/categories";
import { countsPieces } from "@/lib/products/kinds";
import { DOCUMENT_KINDS } from "@/lib/products/validate";
import { CERT_MARKS } from "@/lib/country/marks";
import { COUNTRIES } from "@/lib/countries";
import { MAX_DOCS, MAX_PHOTOS } from "@/lib/products/rules";
import { MAX_SOCIALS, SOCIAL_NETWORKS, networkOf } from "@/lib/products/socials";
import { KindTiles } from "@/components/product/kind-tiles";
import { RubricPicker } from "@/components/product/rubric-picker";
import type { AttrField } from "@/lib/products/attr-field";
import { rubricBranchOfKind, type RubricNode } from "@/lib/rubrics/tree";
import { AttrFields } from "@/components/product/attr-fields";
import { DictateButton } from "@/components/product/dictate-button";
import { BarcodeScanButton } from "@/components/barcode/scan-button";
import { FieldFindings } from "@/components/product/ai-check";
import { ADMIN_TILE_CHOICE } from "@/lib/admin-ui";
import { DirArrow } from "@/components/dir-arrow";
import { ImageStudio } from "@/components/product/image-studio";
import { INPUT, LABEL } from "@/components/product/form-ui";
import { blockApplies } from "@/lib/products/card-layout";
import { MAX_SIZE_ROWS, SIZE_COLUMNS, sizeChartApplies } from "@/lib/products/size-chart";
import { MAX_MATERIALS, MAX_SUPPLY_STEPS, SUPPLY_STAGES, originApplies } from "@/lib/products/origin";
import type { ProductFormValues } from "@/lib/products/form-values";
import {
  RESTRICTION_KEYS,
  hasBanned,
  needsSellerLicense,
  restrictionsOfLevel,
} from "@/lib/products/restrictions";
import { useCountryName } from "@/components/common/country-names";

/**
 * Поля паспорта кусками (слайс DK). Их рисуют **две** двери — полная форма правки
 * (`product-form.tsx`) и мастер создания в один поток (`wizard.tsx`), — поэтому разметка
 * живёт здесь одна. Вторая копия полей разошлась бы с первой в первую же правку: ровно
 * тот дефект, который живой прогон нашёл в BX у двух сборок одной витрины.
 */

/**
 * Имя страны на языке страницы. Реестр `COUNTRIES` держит английские имена, и на русском
 * экране «Germany» рядом с русскими подписями — болезнь, которую живой прогон EI уже
 * ловил у списка стран.
 */
function useCountryLabel() {
  // Имя страны считает сервер: у Node и у браузера свои версии ICU, и у части
  // стран имена расходятся (разбор `src/lib/country-label.ts`).
  const name = useCountryName();
  return (code: string, fallback: string) => name(code) || fallback;
}

// Вид полей живёт в своём модуле: студия картинок рисует те же поля, а кольцо
// импортов «секции ↔ студия» обнулило бы константу (см. `form-ui.ts`).
export { INPUT, LABEL } from "@/components/product/form-ui";

export type Setter = <K extends keyof ProductFormValues>(key: K, value: ProductFormValues[K]) => void;

type Base = { v: ProductFormValues; set: Setter };

/** Загрузка медиа: один обработчик на обе двери — адрес маршрута и коды отказа одни. */
export function useProductMedia(companyId: string, v: ProductFormValues, set: Setter) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * Согласие на права (ТЗ ядра 12.7, слайс EK). Одно на форму: галочка у каждого поля
   * превратилась бы в шум, а форма и есть один сеанс загрузки. Поля выбора файла без
   * неё погашены, и маршрут отвечает `rights_required` — экран без серверной проверки
   * защитой не является (дыра BA).
   */
  const [rights, setRights] = useState(false);

  async function upload(slot: "photo" | "video" | "document", file: File) {
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("companyId", companyId);
      form.set("slot", slot);
      form.set("file", file);
      form.set("rights", "1");
      const res = await fetch("/api/products/media/upload", { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as {
        url?: string;
        error?: string;
        w?: number;
        h?: number;
      };
      if (!res.ok || !data.url) {
        setError(`upload_${data.error ?? "failed"}`);
        return;
      }
      if (slot === "photo")
        set(
          "photos",
          [...v.photos, { url: data.url, ...(data.w && data.h ? { w: data.w, h: data.h } : {}) }].slice(
            0,
            MAX_PHOTOS,
          ),
        );
      else if (slot === "video") set("videoUrl", data.url);
      else set("documents", [...v.documents, { kind: "certificate", url: data.url }].slice(0, MAX_DOCS));
    } finally {
      setUploading(false);
    }
  }

  /**
   * Пачка снимков (слайс FV): «зарядить много фотографий» — живая просьба владельца, а
   * до него каждая загрузка шла своим кругом и вторая затирала бы список, собранный по
   * устаревшему `v.photos`. Поэтому файлы грузятся по очереди, а список пишется **один
   * раз** в конце.
   */
  async function uploadPhotos(files: File[]) {
    if (files.length === 0) return;
    setUploading(true);
    setError(null);
    const added: { url: string; w?: number; h?: number }[] = [];
    try {
      const room = Math.max(0, MAX_PHOTOS - v.photos.length);
      for (const file of files.slice(0, room)) {
        const form = new FormData();
        form.set("companyId", companyId);
        form.set("slot", "photo");
        form.set("file", file);
        form.set("rights", "1");
        const res = await fetch("/api/products/media/upload", { method: "POST", body: form });
        const data = (await res.json().catch(() => ({}))) as {
          url?: string;
          error?: string;
          w?: number;
          h?: number;
        };
        if (!res.ok || !data.url) {
          setError(`upload_${data.error ?? "failed"}`);
          break;
        }
        added.push({ url: data.url, ...(data.w && data.h ? { w: data.w, h: data.h } : {}) });
      }
      if (added.length > 0) set("photos", [...v.photos, ...added].slice(0, MAX_PHOTOS));
    } finally {
      setUploading(false);
    }
  }

  return {
    upload,
    uploadPhotos,
    uploading,
    rights,
    setRights,
    mediaError: error,
    clearMediaError: () => setError(null),
  };
}

export function KindSection({ v, set }: Base) {
  const t = useTranslations("cabinetProducts");
  return (
    <section className="space-y-2">
      <span className={LABEL}>{t("field.kind")}</span>
      {/* Тип решает единицу продажи и кнопку покупателя, поэтому он первым. */}
      <KindTiles value={v.kind} onChange={(kind) => set("kind", kind)} />
      <span className="block text-[11px] text-muted">{t("kindHint")}</span>
      <FieldFindings field="kind" />
    </section>
  );
}

/**
 * Категория. Плитками, а не списком: выбор подгружает шаблон характеристик, то есть это
 * решение, а не настройка. Дерева категорий в проекте нет (реестр плоский, 13 ключей), и
 * поиск по тринадцати словам был бы полем ради поля.
 */
export function CategoryTiles({ v, set }: Base) {
  const t = useTranslations("products");
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {PRODUCT_CATEGORIES.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => set("category", c)}
          aria-pressed={v.category === c}
          className={`${ADMIN_TILE_CHOICE} ${v.category === c ? "border-accent" : ""} text-start`}
        >
          <span className="font-medium min-w-0 break-words leading-snug">{t(`category.${c}`)}</span>
        </button>
      ))}
      <div className="col-span-full">
        <FieldFindings field="category" />
      </div>
    </div>
  );
}

export function CategorySelect({ v, set }: Base) {
  const t = useTranslations("cabinetProducts");
  const tp = useTranslations("products");
  return (
    <label className="block space-y-1">
      <span className={LABEL}>{t("field.category")}</span>
      <select value={v.category} onChange={(e) => set("category", e.target.value)} className={INPUT}>
        {PRODUCT_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {tp(`category.${c}`)}
          </option>
        ))}
      </select>
      <FieldFindings field="category" />
    </label>
  );
}

/**
 * Штрихкод с проверкой «такой паспорт уже есть». Спрашиваем только у того, что лежит на
 * полке: у занятия и услуги кода не бывает вовсе (правило DG).
 */
export function GtinSection({
  v,
  set,
  onCheck,
  duplicateSlug,
  locale,
}: Base & { onCheck: (raw?: string) => void; duplicateSlug: string | null; locale: string }) {
  // Секция сама отвечает, бывает ли она у этого типа (слайс FV): иначе обе двери —
  // форма паспорта и мастер — чинились бы по отдельности, и одну из них забыли бы.
  if (!blockApplies(v.kind, "gtin")) return null;
  const t = useTranslations("cabinetProducts");
  if (!countsPieces(v.kind)) return null;
  return (
    <>
      <label className="block space-y-1">
        <span className={LABEL}>{t("field.gtin")}</span>
        <div className="flex flex-wrap gap-2">
          <input value={v.gtin} onChange={(e) => set("gtin", e.target.value)} className={INPUT} inputMode="numeric" />
          {/* Снятый код сразу идёт в проверку: ради неё его и снимали — ответ «паспорт
              уже есть» нужен до того, как человек начнёт набирать описание. */}
          <BarcodeScanButton
            onCode={(code) => {
              set("gtin", code);
              onCheck(code);
            }}
          />
          <button
            type="button"
            onClick={() => onCheck()}
            className="h-12 px-4 rounded-md border border-hairline text-sm whitespace-nowrap"
          >
            {t("checkGtin")}
          </button>
        </div>
        <span className="block text-[11px] text-muted">{t("gtinHint")}</span>
      </label>

      {duplicateSlug ? (
        <p className="text-sm">
          {t("gtinTaken")}{" "}
          <a href={`/${locale}/product/${duplicateSlug}`} className="text-accent">
            {t("openPassport")}
          </a>
        </p>
      ) : null}
    </>
  );
}

export function NameSection({ v, set }: Base) {
  const t = useTranslations("cabinetProducts");
  return (
    <label className="block space-y-1">
      <span className={LABEL}>{t("field.name")}</span>
      <input value={v.name} onChange={(e) => set("name", e.target.value)} className={INPUT} maxLength={120} />
      <FieldFindings field="name" />
    </label>
  );
}

/** Бренд, производитель, язык паспорта. Категория — отдельным куском: у мастера свой шаг. */
export function BrandSection({ v, set, withCategory }: Base & { withCategory?: boolean }) {
  const t = useTranslations("cabinetProducts");
  return (
    <div className="grid md:grid-cols-2 gap-4">
      <label className="block space-y-1">
        <span className={LABEL}>{t("field.brand")}</span>
        <input value={v.brand} onChange={(e) => set("brand", e.target.value)} className={INPUT} maxLength={120} />
      </label>
      {withCategory ? <CategorySelect v={v} set={set} /> : null}
      <label className="block space-y-1">
        <span className={LABEL}>{t("field.language")}</span>
        <input value={v.language} onChange={(e) => set("language", e.target.value)} className={INPUT} maxLength={5} />
        <span className="block text-[11px] text-muted">{t("languageHint")}</span>
      </label>
    </div>
  );
}

/**
 * Ссылки бренда (ТЗ WPP 23.2, слайс ET): сайт и соцсети. **Типа сети не спрашиваем** —
 * его выводит сервер из домена (`networkOf`), и метка рядом со строкой показывает, что
 * он увидел: иначе человек не знает, опознали его ссылку или нет.
 *
 * Ссылки продавца своих полей не получили намеренно: они уже есть у предприятия
 * (`Company.socials`) и у товара у продавца (`onlineUrl`) — третий набор тех же ссылок
 * разошёлся бы с первыми двумя (болезнь AU).
 */
export function BrandLinksSection({ v, set }: Base) {
  if (!blockApplies(v.kind, "brand")) return null;
  const t = useTranslations("cabinetProducts");
  const rows = v.socials;
  const setRow = (i: number, url: string) => set("socials", rows.map((r, k) => (k === i ? { url } : r)));
  return (
    <div className="space-y-3">
      <label className="block space-y-1">
        <span className={LABEL}>{t("field.brandWebsite")}</span>
        <input
          value={v.brandWebsite}
          onChange={(e) => set("brandWebsite", e.target.value)}
          className={INPUT}
          inputMode="url"
          placeholder="https://example.org"
          maxLength={500}
        />
      </label>
      <div className="space-y-2">
        <span className={LABEL}>{t("field.socials")}</span>
        <p className="text-[11px] text-muted">{t("socialsHint")}</p>
        {rows.map((row, i) => {
          const net = row.url.trim() ? networkOf(row.url.trim()) : null;
          const known = net ? SOCIAL_NETWORKS.find((n) => n.key === net) : null;
          return (
            // Адрес на всю ширину, под ним метка опознанной сети и «Убрать»: одной
            // строкой поле, метка и кнопка не влезают в 280 px (живой замер слайса ET).
            <div key={i} className="space-y-1">
              <input
                value={row.url}
                onChange={(e) => setRow(i, e.target.value)}
                className={INPUT}
                inputMode="url"
                placeholder="https://t.me/brand"
                maxLength={500}
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] text-muted min-w-0 truncate">
                  {row.url.trim() ? (known ? known.label : t("socialsUnknown")) : ""}
                </span>
                <button
                  type="button"
                  onClick={() => set("socials", rows.filter((_, k) => k !== i))}
                  className="shrink-0 h-10 px-3 rounded-md border border-hairline text-[13px]"
                >
                  {t("socialsRemove")}
                </button>
              </div>
            </div>
          );
        })}
        {rows.length < MAX_SOCIALS ? (
          <button
            type="button"
            onClick={() => set("socials", [...rows, { url: "" }])}
            className="h-10 px-3 rounded-md border border-hairline text-[13px]"
          >
            {t("socialsAdd")}
          </button>
        ) : (
          <p className="text-[11px] text-muted">{t("socialsFull", { max: MAX_SOCIALS })}</p>
        )}
      </div>
    </div>
  );
}

/**
 * Таможня (ТЗ WPP 17, слайс EP): код HS и страна происхождения. Шесть знаков — общая
 * часть кода, названная самим ТЗ; национальные расширения (HTS США, CN ЕС) у каждой
 * страны свои, и поля под них мы не заводим, пока не умеем их проверить ни в одной.
 */
export function CustomsSection({ v, set }: Base) {
  if (!blockApplies(v.kind, "customs")) return null;
  const t = useTranslations("cabinetProducts");
  const countryLabel = useCountryLabel();
  return (
    <div className="grid md:grid-cols-2 gap-4">
      <label className="block space-y-1">
        <span className={LABEL}>{t("field.hsCode")}</span>
        <input
          value={v.hsCode}
          onChange={(e) => set("hsCode", e.target.value)}
          className={INPUT}
          inputMode="numeric"
          maxLength={10}
        />
        <span className="block text-[11px] text-muted">{t("hsCodeHint")}</span>
      </label>
    </div>
  );
}

/**
 * Происхождение (ТЗ WPP 5, слайс FE): производитель, страна выпуска, сырьё и цепочка
 * поставки. Свой блок прав — его заполняют производитель и логист (ED), а не создатель
 * карточки.
 *
 * **Сырьё — не состав:** `ingredients` отвечает «что внутри», эти строки — «откуда
 * взялось», и подсказка говорит это словами, чтобы человек не набрал состав дважды.
 * Партии здесь нет: она принадлежит паре «предприятие × товар» и живёт у остатка (EY).
 */
export function OriginSection({ v, set }: Base) {
  const t = useTranslations("cabinetProducts");
  const countryLabel = useCountryLabel();
  // Происхождение бывает у товара: у занятия и услуги сырья и цепочки не бывает, и
  // раздел был бы обманкой (правило BI, как сетка в FB).
  if (!originApplies(v.kind)) return null;
  const countryOptions = (
    <>
      <option value="">{t("originNone")}</option>
      {COUNTRIES.map((c) => (
        <option key={c.code} value={c.code}>
          {countryLabel(c.code, c.name)}
        </option>
      ))}
    </>
  );
  const patchMaterial = (i: number, next: Partial<ProductFormValues["materials"][number]>) => {
    const list = [...v.materials];
    list[i] = { ...list[i], ...next };
    set("materials", list);
  };
  const patchStep = (i: number, next: Partial<ProductFormValues["supplyChain"][number]>) => {
    const list = [...v.supplyChain];
    list[i] = { ...list[i], ...next };
    set("supplyChain", list);
  };
  return (
    <section className="space-y-4">
      <span className={LABEL}>{t("origin.heading")}</span>
      <p className="text-[11px] text-muted">{t("origin.hint")}</p>
      <div className="grid md:grid-cols-2 gap-4">
        <label className="block space-y-1">
          <span className={LABEL}>{t("field.manufacturerName")}</span>
          <input
            value={v.manufacturerName}
            onChange={(e) => set("manufacturerName", e.target.value)}
            className={INPUT}
            maxLength={120}
          />
        </label>
        <label className="block space-y-1">
          <span className={LABEL}>{t("field.originCountry")}</span>
          <select
            value={v.originCountry}
            onChange={(e) => set("originCountry", e.target.value)}
            className={INPUT}
          >
            {countryOptions}
          </select>
        </label>
      </div>
      <FieldFindings field="origin" />

      <div className="space-y-2">
        <span className="text-[11px] text-muted">{t("origin.materialsLabel")}</span>
        <p className="text-[11px] text-muted">{t("origin.materialsHint")}</p>
        {v.materials.map((m, i) => (
          <div key={i} className="space-y-2 rounded-md border border-hairline p-2">
            <div className="grid md:grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="text-[11px] text-muted">{t("origin.material")}</span>
                <input
                  value={m.material}
                  onChange={(e) => patchMaterial(i, { material: e.target.value })}
                  className={INPUT}
                  maxLength={60}
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-muted">{t("origin.country")}</span>
                <select
                  value={m.country}
                  onChange={(e) => patchMaterial(i, { country: e.target.value })}
                  className={INPUT}
                >
                  {countryOptions}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-muted">{t("origin.supplier")}</span>
                <input
                  value={m.supplier}
                  onChange={(e) => patchMaterial(i, { supplier: e.target.value })}
                  className={INPUT}
                  maxLength={60}
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-muted">{t("origin.note")}</span>
                <input
                  value={m.note}
                  onChange={(e) => patchMaterial(i, { note: e.target.value })}
                  className={INPUT}
                  maxLength={200}
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => set("materials", v.materials.filter((_, j) => j !== i))}
              className="h-10 px-3 rounded-md border border-hairline text-[13px]"
            >
              {t("origin.removeMaterial")}
            </button>
          </div>
        ))}
        {v.materials.length < MAX_MATERIALS ? (
          <button
            type="button"
            onClick={() => set("materials", [...v.materials, { material: "", country: "", supplier: "", note: "" }])}
            className="rounded-md border border-hairline px-3 py-2 text-sm"
          >
            {t("origin.addMaterial")}
          </button>
        ) : (
          <p className="text-[11px] text-muted">{t("origin.materialsFull", { max: MAX_MATERIALS })}</p>
        )}
      </div>

      <div className="space-y-2">
        <span className="text-[11px] text-muted">{t("origin.chainLabel")}</span>
        <p className="text-[11px] text-muted">{t("origin.chainHint")}</p>
        {v.supplyChain.map((step, i) => (
          <div key={i} className="space-y-2 rounded-md border border-hairline p-2">
            <div className="grid md:grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="text-[11px] text-muted">{t("origin.stage")}</span>
                <select
                  value={step.stage}
                  onChange={(e) => patchStep(i, { stage: e.target.value })}
                  className={INPUT}
                >
                  <option value="">{t("origin.stagePick")}</option>
                  {SUPPLY_STAGES.map((stage) => (
                    <option key={stage} value={stage}>
                      {t(`supplyStage.${stage}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-muted">{t("origin.country")}</span>
                <select
                  value={step.country}
                  onChange={(e) => patchStep(i, { country: e.target.value })}
                  className={INPUT}
                >
                  {countryOptions}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-muted">{t("origin.company")}</span>
                <input
                  value={step.company}
                  onChange={(e) => patchStep(i, { company: e.target.value })}
                  className={INPUT}
                  maxLength={60}
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-muted">{t("origin.note")}</span>
                <input
                  value={step.note}
                  onChange={(e) => patchStep(i, { note: e.target.value })}
                  className={INPUT}
                  maxLength={200}
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              {/* Порядок шагов — это маршрут: переставляет его человек, а не сортировка
                  по реестру этапов. Стрелки со словами (правило BZ): голая стрелка
                  ничего не говорит. */}
              {i > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    const list = [...v.supplyChain];
                    [list[i - 1], list[i]] = [list[i], list[i - 1]];
                    set("supplyChain", list);
                  }}
                  className="h-10 px-3 rounded-md border border-hairline text-[13px]"
                >
                  {t("origin.moveUp")}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => set("supplyChain", v.supplyChain.filter((_, j) => j !== i))}
                className="h-10 px-3 rounded-md border border-hairline text-[13px]"
              >
                {t("origin.removeStep")}
              </button>
            </div>
          </div>
        ))}
        {v.supplyChain.length < MAX_SUPPLY_STEPS ? (
          <button
            type="button"
            onClick={() =>
              set("supplyChain", [...v.supplyChain, { stage: "", country: "", company: "", note: "" }])
            }
            className="rounded-md border border-hairline px-3 py-2 text-sm"
          >
            {t("origin.addStep")}
          </button>
        ) : (
          <p className="text-[11px] text-muted">{t("origin.chainFull", { max: MAX_SUPPLY_STEPS })}</p>
        )}
      </div>
    </section>
  );
}

/** Длинные тексты с диктовкой. Какие именно — выбирает дверь: у мастера они на своём шаге. */
export function TextSection({ v, set, field, rows }: Base & { field: "description" | "usage" | "ingredients"; rows: number }) {
  // Состав бывает у товара (слайс FV): у занятия, услуги и абонемента его не бывает, а
  // поле, которого не бывает, — обманка (правило BI).
  if (field === "ingredients" && !blockApplies(v.kind, "ingredients")) return null;
  const t = useTranslations("cabinetProducts");
  return (
    <div className="space-y-2">
      <label className="block space-y-1">
        <span className={LABEL}>{t(`field.${field}`)}</span>
        <textarea value={v[field]} onChange={(e) => set(field, e.target.value)} rows={rows} className={INPUT} />
      </label>
      {/* Кнопка диктовки — рядом с полем, а не внутри подписи: нажатие на подпись
          отдаёт палец полю, и микрофон из неё было бы не нажать. */}
      <DictateButton language={v.language} value={v[field]} onChange={(next) => set(field, next)} />
      <FieldFindings field={field} />
    </div>
  );
}

/**
 * Рубрика занятия (слайс DX). Отдельным куском, как категория: её выбор подставляет
 * категорию каталога и меняет состав полей характеристик, то есть это решение, а не
 * настройка. Справочник пуст — куска нет вовсе (правило BI «обманка хуже отказа»).
 */
export function RubricSection({
  v,
  set,
  tree,
  locale,
  compact,
  fallback,
  companyId,
}: Base & { tree: RubricNode[]; locale: string; compact?: boolean; fallback?: ReactNode; companyId?: string }) {
  // Ветка следует из типа позиции (слайс JR): у услуги и аренды рубрики нет вовсе — их
  // ось группа каталога (FX, JE), — и куска тогда нет, кроме уже стоящей рубрики.
  const branch = rubricBranchOfKind(v.kind);
  if (!branch && !v.rubricId) return fallback ? <>{fallback}</> : null;
  return (
    <RubricPicker
      tree={tree}
      branch={branch ?? "SERVICES"}
      locale={locale}
      compact={compact}
      rubricId={v.rubricId}
      styleIds={v.rubricStyleIds}
      onPick={(id, categoryKey) => {
        set("rubricId", id);
        // Группу каталога подставляет и сервер; здесь — чтобы шаблон характеристик и
        // шаг мастера увидели её сразу, а не после сохранения.
        if (categoryKey) set("category", categoryKey);
      }}
      onStyles={(ids) => set("rubricStyleIds", ids)}
      fallback={fallback}
      propose={companyId && branch ? { companyId, productId: v.id ?? null } : null}
    />
  );
}

export function AttributesSection({ v, set, rubricFields }: Base & { rubricFields?: readonly AttrField[] }) {
  const t = useTranslations("cabinetProducts");
  return (
    <section className="space-y-2">
      <span className={LABEL}>{t("field.attributes")}</span>
      {/* Поля шаблона рубрики, типа и категории; свои пары — ниже (слайсы DG и DX). */}
      <AttrFields
        kind={v.kind}
        category={v.category}
        attributes={v.attributes}
        onChange={(next) => set("attributes", next)}
        rubricFields={rubricFields}
      />
      <FieldFindings field="attributes" />
    </section>
  );
}

/**
 * Размерная сетка (ТЗ WPP 17, слайс FB). Сетку **заводит продавец**: общая таблица
 * платформы «M = US 8» врала бы у половины марок (разбор EP). Поле есть только у товара —
 * у занятия и услуги размеров не бывает, а поле, которого не бывает, обманка (BI).
 */
export function SizeChartSection({ v, set }: Base) {
  const t = useTranslations("cabinetProducts");
  if (!sizeChartApplies(v.kind)) return null;
  const rows = v.sizeRows;
  const patch = (index: number, next: Partial<ProductFormValues["sizeRows"][number]>) => {
    const list = [...rows];
    list[index] = { ...list[index], ...next };
    set("sizeRows", list);
  };
  return (
    <section className="space-y-2">
      <span className={LABEL}>{t("field.sizeChart")}</span>
      <p className="text-[11px] text-muted">{t("sizeChartHint")}</p>
      <label className="block space-y-1">
        <span className="text-[11px] text-muted">{t("field.sizeMeasureLabel")}</span>
        <input
          value={v.sizeMeasureLabel}
          onChange={(e) => set("sizeMeasureLabel", e.target.value)}
          className={INPUT}
          placeholder={t("sizeMeasurePlaceholder")}
        />
      </label>
      {rows.map((r, i) => (
        <div key={i} className="space-y-2 rounded-md border border-hairline p-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="text-[11px] text-muted">{t("sizeLabel")}</span>
              <input value={r.label} onChange={(e) => patch(i, { label: e.target.value })} className={INPUT} />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-muted">{t("sizeMeasureCm")}</span>
              <input
                value={r.measureCm}
                onChange={(e) => patch(i, { measureCm: e.target.value })}
                className={INPUT}
                inputMode="decimal"
              />
            </label>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {SIZE_COLUMNS.map((col) => (
              <label key={col} className="block space-y-1">
                <span className="text-[11px] text-muted">{t(`sizeColumn.${col}`)}</span>
                <input value={r[col]} onChange={(e) => patch(i, { [col]: e.target.value })} className={INPUT} />
              </label>
            ))}
          </div>
          <button
            type="button"
            onClick={() => set("sizeRows", rows.filter((_, j) => j !== i))}
            className="text-xs text-muted underline"
          >
            {t("removeSizeRow")}
          </button>
        </div>
      ))}
      {rows.length < MAX_SIZE_ROWS ? (
        <button
          type="button"
          onClick={() =>
            set("sizeRows", [...rows, { label: "", us: "", eu: "", uk: "", jp: "", cn: "", measureCm: "" }])
          }
          className="rounded-md border border-hairline px-3 py-2 text-sm"
        >
          {t("addSizeRow")}
        </button>
      ) : (
        <p className="text-[11px] text-muted">{t("sizeRowsFull", { max: MAX_SIZE_ROWS })}</p>
      )}
    </section>
  );
}

type Media = {
  upload: (slot: "photo" | "video" | "document", file: File) => void;
  /** Пачка снимков одной дверью (слайс FV): «зарядить много фотографий» сразу. */
  uploadPhotos?: (files: File[]) => void;
  /** Согласие на права дано — иначе поле выбора файла погашено (слайс EK). */
  rights: boolean;
};

export function PhotosSection({
  v,
  set,
  upload,
  uploadPhotos,
  rights,
  imageAi,
}: Base & Media & {
  /**
   * Картинки с ИИ (слайс GL). `null` — ключа службы нет, и кнопок нет вовсе: кнопка,
   * за которой ничего не стоит, хуже её отсутствия (правило BI). Признак приходит с
   * сервера страницы, а не спрашивается браузером.
   */
  imageAi?: { companyId: string; productId: string; remaining: number } | null;
}) {
  const t = useTranslations("cabinetProducts");
  // Какой кадр правим: номер в ленте, `-1` — создаём новый, `null` — окно закрыто.
  const [studio, setStudio] = useState<number | null>(null);
  const move = (i: number, step: number) => {
    const to = i + step;
    if (to < 0 || to >= v.photos.length) return;
    const next = [...v.photos];
    [next[i], next[to]] = [next[to], next[i]];
    set("photos", next);
  };
  return (
    <section className="space-y-2">
      <span className={LABEL}>{t("field.photos")}</span>
      {/* Первый кадр — обложка: он же стоит в каталоге, в ленте новостей и в превью
          пересланной ссылки. Поэтому порядок правится здесь, а не угадывается. */}
      <p className="text-[12px] text-muted">{t("photosHint")}</p>
      <div className="flex flex-wrap gap-2">
        {v.photos.map((p, i) => (
          <div key={p.url} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.url} alt="" className="h-20 w-20 rounded-md border border-hairline object-cover" />
            {i === 0 ? (
              <span className="absolute inset-x-0 top-0 rounded-t-md bg-accent px-1 text-center text-[10px] font-semibold text-accent-foreground">
                {t("photosCover")}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => set("photos", v.photos.filter((_, j) => j !== i))}
              className="absolute -top-2 -end-2 h-6 w-6 rounded-full border border-hairline bg-card text-xs"
              aria-label={t("remove")}
            >
              ✕
            </button>
            {v.photos.length > 1 ? (
              <span className="absolute inset-x-0 bottom-0 flex">
                <button
                  type="button"
                  onClick={() => move(i, -1)}
                  disabled={i === 0}
                  aria-label={t("photosLeft")}
                  className="flex-1 bg-black/60 text-[12px] text-white disabled:opacity-40"
                >
                  <DirArrow back />
                </button>
                <button
                  type="button"
                  onClick={() => move(i, 1)}
                  disabled={i === v.photos.length - 1}
                  aria-label={t("photosRight")}
                  className="flex-1 bg-black/60 text-[12px] text-white disabled:opacity-40"
                >
                  <DirArrow />
                </button>
              </span>
            ) : null}
          </div>
        ))}
      </div>
      {imageAi ? (
        <div className="flex flex-wrap gap-2">
          {v.photos.map((p, i) => (
            <button
              key={`ai-${p.url}`}
              type="button"
              onClick={() => setStudio(i)}
              className="h-12 rounded-[14px] border border-hairline bg-card px-3 text-[12.5px] font-semibold"
            >
              {t("image.editPhoto", { n: i + 1 })}
            </button>
          ))}
          {v.photos.length < MAX_PHOTOS ? (
            <button
              type="button"
              onClick={() => setStudio(-1)}
              className="h-12 rounded-[14px] border border-hairline bg-card px-3 text-[12.5px] font-semibold"
            >
              {t("image.createPhoto")}
            </button>
          ) : null}
        </div>
      ) : null}
      {imageAi && studio !== null ? (
        <ImageStudio
          companyId={imageAi.companyId}
          productId={imageAi.productId}
          photoIndex={studio >= 0 ? studio : null}
          sourceUrl={studio >= 0 ? (v.photos[studio]?.url ?? null) : null}
          remaining={imageAi.remaining}
          rights={rights}
          onClose={() => setStudio(null)}
          onSaved={(photo) => set("photos", [...v.photos, photo].slice(0, MAX_PHOTOS))}
          onReplace={(photo) => {
            if (studio < 0) return;
            const next = [...v.photos];
            next[studio] = photo;
            set("photos", next);
          }}
        />
      ) : null}
      {v.photos.length < MAX_PHOTOS ? (
        <FilePicker
          label={t("photosPick")}
          multiple
          disabled={!rights}
          accept="image/png,image/jpeg,image/webp"
          onFiles={(list) => {
            const files = Array.from(list);
            if (files.length > 1 && uploadPhotos) uploadPhotos(files);
            else if (files[0]) upload("photo", files[0]);
          }}
        />
      ) : null}
      <FieldFindings field="photos" />
    </section>
  );
}

export function VideoSection({ v, set, upload, rights }: Base & Media) {
  const t = useTranslations("cabinetProducts");
  return (
    <section className="space-y-2">
      <span className={LABEL}>{t("field.video")}</span>
      {v.videoUrl ? (
        <div className="space-y-2">
          <video src={v.videoUrl} controls className="w-full max-w-[320px] rounded-md" />
          <button type="button" onClick={() => set("videoUrl", null)} className="h-12 px-4 rounded-md border border-hairline text-sm">
            {t("removeVideo")}
          </button>
        </div>
      ) : (
        <>
          <FilePicker
            label={t("videoPick")}
            disabled={!rights}
            accept="video/mp4"
            onFiles={(files) => upload("video", files[0]!)}
          />
          <span className="block text-[11px] text-muted">{t("videoHint")}</span>
        </>
      )}
    </section>
  );
}

/**
 * Поля сертификации одного документа. Знак — **необязателен**: не каждый документ
 * паспорта является сертификатом, и требовать знак у инструкции значило бы заставить
 * продавца врать. Остальные поля спрашиваются только при выбранном знаке: номер и срок
 * без знака ничего не говорят.
 */
function CertFields({ v, set, index }: Base & { index: number }) {
  const t = useTranslations("cabinetProducts");
  const countryLabel = useCountryLabel();
  const d = v.documents[index];
  const patch = (next: Partial<ProductFormValues["documents"][number]>) => {
    const list = [...v.documents];
    list[index] = { ...list[index], ...next };
    set("documents", list);
  };
  const mark = d.mark ?? "";
  return (
    <div className="space-y-2">
      <label className="block space-y-1">
        <span className={LABEL}>{t("cert.mark")}</span>
        <select value={mark} onChange={(e) => patch({ mark: e.target.value || undefined })} className={INPUT}>
          <option value="">{t("cert.markNone")}</option>
          {CERT_MARKS.map((m) => (
            <option key={m} value={m}>
              {m === "other" ? t("cert.markOther") : m}
            </option>
          ))}
        </select>
      </label>
      {mark ? (
        <div className="grid md:grid-cols-2 gap-2">
          {mark === "other" ? (
            <label className="block space-y-1 md:col-span-2">
              <span className={LABEL}>{t("cert.markCustom")}</span>
              <input
                value={d.markCustom ?? ""}
                onChange={(e) => patch({ markCustom: e.target.value || undefined })}
                className={INPUT}
                maxLength={120}
              />
            </label>
          ) : null}
          <label className="block space-y-1">
            <span className={LABEL}>{t("cert.number")}</span>
            <input
              value={d.number ?? ""}
              onChange={(e) => patch({ number: e.target.value || undefined })}
              className={INPUT}
              maxLength={120}
            />
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>{t("cert.issuedBy")}</span>
            <input
              value={d.issuedBy ?? ""}
              onChange={(e) => patch({ issuedBy: e.target.value || undefined })}
              className={INPUT}
              maxLength={120}
            />
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>{t("cert.expiresOn")}</span>
            <input
              type="date"
              value={d.expiresOn ?? ""}
              onChange={(e) => patch({ expiresOn: e.target.value || undefined })}
              className={INPUT}
            />
          </label>
          <label className="block space-y-1">
            <span className={LABEL}>{t("cert.linkUrl")}</span>
            <input
              value={d.linkUrl ?? ""}
              onChange={(e) => patch({ linkUrl: e.target.value || undefined })}
              className={INPUT}
              placeholder="https://"
              maxLength={500}
            />
            <span className="block text-[11px] text-muted">{t("cert.linkHint")}</span>
          </label>
          <label className="block space-y-1 md:col-span-2">
            <span className={LABEL}>{t("cert.countries")}</span>
            <select
              multiple
              value={d.countries ?? []}
              onChange={(e) =>
                patch({
                  countries: [...e.target.selectedOptions].map((o) => o.value).filter(Boolean),
                })
              }
              className={`${INPUT} h-28`}
            >
              {COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {countryLabel(c.code, c.name)}
                </option>
              ))}
            </select>
            <span className="block text-[11px] text-muted">{t("cert.countriesHint")}</span>
          </label>
        </div>
      ) : null}
    </div>
  );
}

export function DocsSection({ v, set, upload, rights }: Base & Media) {
  const t = useTranslations("cabinetProducts");
  return (
    <section className="space-y-2">
      <span className={LABEL}>{t("field.documents")}</span>
      {v.documents.map((d, i) => (
        <div key={d.url} className="space-y-2 border border-hairline rounded-md p-2">
          <div className="flex gap-2 items-center">
          <select
            value={d.kind}
            onChange={(e) => {
              const next = [...v.documents];
              next[i] = { ...next[i], kind: e.target.value };
              set("documents", next);
            }}
            className={INPUT}
          >
            {DOCUMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`documentKind.${k}`)}
              </option>
            ))}
          </select>
          <a href={d.url} target="_blank" rel="noopener noreferrer" className="text-sm text-accent whitespace-nowrap">
            {t("openFile")}
          </a>
          <button
            type="button"
            onClick={() => set("documents", v.documents.filter((_, j) => j !== i))}
            className="h-12 px-3 rounded-md border border-hairline text-sm"
            aria-label={t("remove")}
          >
            ✕
          </button>
          </div>
          {/* Сертификация (ТЗ WPP 17, слайс EP): знак, номер, кем подтверждён, срок,
              страны и адрес реестра. Поля стоят у документа, а не своей таблицей: там
              уже есть блок прав, согласование версий и жалоба правообладателя (EK). */}
          <CertFields v={v} set={set} index={i} />
        </div>
      ))}
      {v.documents.length < MAX_DOCS ? (
        <FilePicker
          label={t("documentPick")}
          disabled={!rights}
          accept="application/pdf,image/png,image/jpeg,image/webp"
          onFiles={(files) => upload("document", files[0]!)}
        />
      ) : null}
      <FieldFindings field="documents" />
    </section>
  );
}

/**
 * Группы ограничений (ТЗ WPP 12.4, слайс EH). Плитками, как тип и категория: это решение
 * о сути вещи, а не настройка. Запрещённые и ограниченные стоят **разными рядами** со
 * своими словами: у них разные последствия, и один список читался бы как «это всё
 * нельзя».
 *
 * Вопрос задаётся вслух, а не угадывается нами: своего распознавателя запрещённого по
 * словам описания у нас нет, и ложный запрет хуже пропущенного паспорта (разбор DQ).
 */
export function RestrictionsSection({ v, set }: Base) {
  if (!blockApplies(v.kind, "restrictions")) return null;
  const t = useTranslations("cabinetProducts");
  const tp = useTranslations("products");
  const picked = new Set(v.restrictions);

  function toggle(key: string) {
    const next = picked.has(key) ? v.restrictions.filter((k) => k !== key) : [...v.restrictions, key];
    set("restrictions", RESTRICTION_KEYS.filter((k) => next.includes(k)));
  }

  const row = (level: "banned" | "restricted") => (
    <div className="space-y-1.5">
      <span className="block text-[11px] text-muted">{t(`restrictions.${level}Hint`)}</span>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {restrictionsOfLevel(level).map((spec) => (
          <button
            key={spec.key}
            type="button"
            onClick={() => toggle(spec.key)}
            aria-pressed={picked.has(spec.key)}
            className={`${ADMIN_TILE_CHOICE} ${picked.has(spec.key) ? "border-accent" : ""} text-start`}
          >
            <span className="min-w-0 break-words font-medium leading-snug">
              {tp(`restrictions.key.${spec.key}`)}
            </span>
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <section className="space-y-3">
      <span className={LABEL}>{t("restrictions.heading")}</span>
      {row("restricted")}
      {row("banned")}
      {picked.size > 0 && hasBanned(v.restrictions) ? (
        <p className="rounded-md border border-down/40 bg-down/10 p-2.5 text-[12px] leading-snug text-down">
          {t("restrictions.bannedWarning")}
        </p>
      ) : null}
      {needsSellerLicense(v.restrictions) ? (
        <p className="rounded-md border border-hairline bg-card-alt p-2.5 text-[12px] leading-snug text-muted-strong">
          {t("restrictions.licenseWarning")}
        </p>
      ) : null}
      <FieldFindings field="restrictions" />
    </section>
  );
}

/**
 * Гарантия **производителя** (ТЗ WPP 12.6, слайс EJ). Блок `general`: правку доверяем
 * тому же, кому доверены название, категория и группа ограничений — товароведу с
 * открытым «описанием» срок гарантии не принадлежит.
 *
 * Месяцы, а не дни: мир меряет гарантию месяцами (12, 24), а возврат днями (14, 30), и
 * общей единицы у них нет. Пусто — гарантии не названо; ноль гарантией не является.
 */
export function WarrantySection({ v, set }: Base) {
  if (!blockApplies(v.kind, "warranty")) return null;
  const t = useTranslations("cabinetProducts");
  return (
    <section className="space-y-2">
      <span className={LABEL}>{t("warranty.heading")}</span>
      <label className="block space-y-1">
        <span className="block text-[11px] text-muted">{t("warranty.months")}</span>
        <input
          value={v.warrantyMonths}
          onChange={(e) => set("warrantyMonths", e.target.value)}
          inputMode="numeric"
          placeholder="24"
          className={`${INPUT} num`}
        />
      </label>
      <label className="block space-y-1">
        <span className="block text-[11px] text-muted">{t("warranty.terms")}</span>
        <textarea
          value={v.warrantyTerms}
          onChange={(e) => set("warrantyTerms", e.target.value)}
          rows={2}
          maxLength={2000}
          className={INPUT}
        />
      </label>
      <p className="text-[11px] leading-snug text-muted">{t("warranty.note")}</p>
    </section>
  );
}

/**
 * Ставка рекомендателю (слайс GI, ТЗ универсального профиля: «параметры реферального
 * кешбэка хранятся в паспорте и наследуются карточками продавцов»).
 *
 * Умолчание для всех продавцов этой вещи: своя ставка предложения сильнее — ближайшая к
 * продавцу побеждает (порядок BD). Это **не кэшбэк**: кэшбэк обещан тому, кто купил, а
 * эта ставка — тому, кто привёл покупателя. Блок `general`: такое же утверждение о вещи,
 * как гарантия производителя, и доверено тому же.
 */
export function ReferralSection({ v, set }: Base) {
  const t = useTranslations("cabinetProducts");
  return (
    <section className="space-y-2">
      <span className={LABEL}>{t("referral.heading")}</span>
      <label className="block space-y-1">
        <span className="block text-[11px] text-muted">{t("referral.percent")}</span>
        <input
          value={v.referralPercent}
          onChange={(e) => set("referralPercent", e.target.value)}
          inputMode="decimal"
          placeholder="—"
          className={`${INPUT} num`}
        />
      </label>
      <p className="text-[11px] leading-snug text-muted">{t("referral.note")}</p>
    </section>
  );
}
