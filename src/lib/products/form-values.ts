/**
 * Значения формы паспорта. Отдельным модулем, а не в самой форме: форма — клиентский
 * компонент, а пустые значения нужны серверной странице, и вызов функции из клиентского
 * модуля на сервере падает («it can only be rendered as a Component») — поймано живым
 * прогоном.
 */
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
  photos: { url: string; label?: string }[];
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
  /** Таможня (ТЗ WPP 17, слайс EP): шесть знаков HS и страна происхождения. */
  hsCode: string;
  originCountry: string;
  /**
   * Ссылки бренда (ТЗ WPP 23.2, слайс ET): сайт и соцсети. В форме хранится только
   * адрес — сеть выводит сервер из домена, и второго поля под тип нет намеренно.
   */
  brandWebsite: string;
  socials: { url: string }[];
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
    hsCode: "",
    originCountry: "",
    brandWebsite: "",
    socials: [],
  };
}
