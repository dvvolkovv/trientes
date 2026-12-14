/**
 * Значения формы паспорта. Отдельным модулем, а не в самой форме: форма — клиентский
 * компонент, а пустые значения нужны серверной странице, и вызов функции из клиентского
 * модуля на сервере падает («it can only be rendered as a Component») — поймано живым
 * прогоном.
 */
import { asProductSocials } from "@/lib/products/socials";
import { parseSizeChart } from "@/lib/products/size-chart";
import { asMaterials, asSupplyChain } from "@/lib/products/origin";

export type ProductFormValues = {
  id?: string;
  name: string;
  kind: string;
  brand: string;
  manufacturerName: string;
  category: string;
  language: string;
  gtin: string;
  description: string;
  usage: string;
  ingredients: string;
  attributes: { key: string; value: string; unit?: string }[];
  /** Размеры пишет загрузка (слайс FV): по ним кадр галереи принимает форму снимка. */
  photos: { url: string; label?: string; w?: number; h?: number }[];
  videoUrl: string | null;
  documents: {
    kind: string;
    url: string;
    label?: string;
    /** Сертификация (слайс EP): знак, номер, кем подтверждён, срок, страны, реестр. */
    mark?: string;
    markCustom?: string;
    countries?: string[];
    number?: string;
    issuedBy?: string;
    expiresOn?: string;
    linkUrl?: string;
  }[];
  /** Направление справочника рубрик (слайс DX) и отмеченные стили этого направления. */
  rubricId: string | null;
  rubricStyleIds: string[];
  /** Запрещённые и ограниченные группы (ТЗ WPP 12.4, слайс EH). */
  restrictions: string[];
  /**
   * Гарантия **производителя** (ТЗ WPP 12.6, слайс EJ): срок в месяцах и условия
   * словами. Гарантия продавца живёт в его предложении — на карточке стоят обе.
   */
  warrantyMonths: string;
  warrantyTerms: string;
  /**
   * Ставка рекомендателю (слайс GI, ТЗ универсального профиля): умолчание владельца
   * паспорта, наследуемое карточками продавцов. Пусто — обещания нет, и кнопки
   * «Рекомендовать» у продавцов этой вещи не будет, пока они не назовут своё число.
   */
  referralPercent: string;
  /** Таможня (ТЗ WPP 17, слайс EP): шесть знаков HS и страна происхождения. */
  hsCode: string;
  originCountry: string;
  /**
   * Ссылки бренда (ТЗ WPP 23.2, слайс ET): сайт и соцсети. В форме хранится только
   * адрес — сеть выводит сервер из домена, и второго поля под тип нет намеренно.
   */
  brandWebsite: string;
  socials: { url: string }[];
  /**
   * Размерная сетка (ТЗ WPP 17, слайс FB). В форме мерка строкой — человек набирает
   * «96», а число из неё делает разбор.
   */
  sizeMeasureLabel: string;
  sizeRows: { label: string; us: string; eu: string; uk: string; jp: string; cn: string; measureCm: string }[];
  /**
   * Происхождение (ТЗ WPP 5, слайс FE): сырьё и цепочка поставки. В форме те же поля,
   * что в базе — строками: разбор отвергает строку без названия материала и шаг без
   * этапа вслух, а пустую целиком пропускает.
   */
  materials: { material: string; country: string; supplier: string; note: string }[];
  supplyChain: { stage: string; country: string; company: string; note: string }[];
};

export function emptyProduct(language: string): ProductFormValues {
  return {
    name: "",
    kind: "GOODS",
    brand: "",
    manufacturerName: "",
    category: "other",
    language,
    gtin: "",
    description: "",
    usage: "",
    ingredients: "",
    attributes: [],
    photos: [],
    videoUrl: null,
    documents: [],
    rubricId: null,
    rubricStyleIds: [],
    restrictions: [],
    warrantyMonths: "",
    warrantyTerms: "",
    referralPercent: "",
    hsCode: "",
    originCountry: "",
    brandWebsite: "",
    socials: [],
    sizeMeasureLabel: "",
    sizeRows: [],
    materials: [],
    supplyChain: [],
  };
}

/**
 * Значения формы из строки паспорта. Одна дверь на оба места — правку паспорта и
 * возврат в черновик мастера: они собирали один и тот же объект **дважды**, и новое
 * поле (размерная сетка слайса FB) первым же сохранением из мастера терялось бы молча.
 * Тот же урок, что две сборки одной витрины в BX.
 */
export function productFormValues(row: {
  id: string;
  name: string;
  kind: string;
  brand: string | null;
  manufacturerName: string | null;
  category: string;
  language: string;
  gtin: string | null;
  description: string;
  usage: string | null;
  ingredients: string | null;
  attributes: unknown;
  photos: unknown;
  videoUrl: string | null;
  documents: unknown;
  rubricId: string | null;
  rubricStyleIds: string[];
  restrictions: string[];
  warrantyMonths: number | null;
  warrantyTerms: string | null;
  referralPercent: unknown;
  hsCode: string | null;
  originCountry: string | null;
  brandWebsite: string | null;
  socials: unknown;
  sizeChart: unknown;
  materials: unknown;
  supplyChain: unknown;
}): ProductFormValues {
  const chart = parseSizeChart(row.sizeChart);
  const value = chart.ok ? chart.value : null;
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    brand: row.brand ?? "",
    manufacturerName: row.manufacturerName ?? "",
    category: row.category,
    language: row.language,
    gtin: row.gtin ?? "",
    description: row.description,
    usage: row.usage ?? "",
    ingredients: row.ingredients ?? "",
    attributes: Array.isArray(row.attributes) ? (row.attributes as ProductFormValues["attributes"]) : [],
    photos: Array.isArray(row.photos) ? (row.photos as ProductFormValues["photos"]) : [],
    videoUrl: row.videoUrl,
    documents: Array.isArray(row.documents) ? (row.documents as ProductFormValues["documents"]) : [],
    rubricId: row.rubricId,
    rubricStyleIds: row.rubricStyleIds,
    restrictions: row.restrictions,
    // Гарантия производителя (слайс EJ): пусто — не названа, ноль гарантией не является.
    warrantyMonths: row.warrantyMonths ? String(row.warrantyMonths) : "",
    warrantyTerms: row.warrantyTerms ?? "",
    // Ставка рекомендателю (слайс GI): пусто — обещания нет (правило BD).
    referralPercent: row.referralPercent === null || row.referralPercent === undefined ? "" : String(row.referralPercent),
    hsCode: row.hsCode ?? "",
    originCountry: row.originCountry ?? "",
    // Ссылки бренда (слайс ET): в форме только адрес — сеть выводит сервер из домена.
    brandWebsite: row.brandWebsite ?? "",
    socials: asProductSocials(row.socials).map((s) => ({ url: s.url })),
    // Происхождение (слайс FE): необязательные поля читаются пустой строкой — форма
    // держит их строками, а разбор обратно делает из них отсутствие поля.
    materials: asMaterials(row.materials).map((m) => ({
      material: m.material,
      country: m.country ?? "",
      supplier: m.supplier ?? "",
      note: m.note ?? "",
    })),
    supplyChain: asSupplyChain(row.supplyChain).map((s) => ({
      stage: s.stage,
      country: s.country ?? "",
      company: s.company ?? "",
      note: s.note ?? "",
    })),
    sizeMeasureLabel: value?.measureLabel ?? "",
    sizeRows: (value?.rows ?? []).map((r) => ({
      label: r.label,
      us: r.us ?? "",
      eu: r.eu ?? "",
      uk: r.uk ?? "",
      jp: r.jp ?? "",
      cn: r.cn ?? "",
      measureCm: r.measureCm === undefined ? "" : String(r.measureCm),
    })),
  };
}

/** Сетка из значений формы — в том виде, в каком её принимает разбор. */
export function sizeChartFromValues(v: ProductFormValues): { measureLabel: string; rows: ProductFormValues["sizeRows"] } {
  return { measureLabel: v.sizeMeasureLabel, rows: v.sizeRows };
}

/**
 * Что форма посылает действию. Одна дверь: правка, мастер и предложение правки собирали
 * `{ ...v, videoUrl }` каждый по-своему, а размерная сетка живёт в форме двумя полями и
 * одним в паспорте — забудь сборку в одном месте, и набранное там пропадёт молча.
 */
export function productPayload(v: ProductFormValues) {
  return { ...v, videoUrl: v.videoUrl ?? "", sizeChart: sizeChartFromValues(v) };
}
