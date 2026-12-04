/**
 * Начальные значения формы мини-паспорта — свой модуль, а не часть клиентского
 * компонента.
 *
 * Прецедент BB дословно: серверная страница, позвавшая `emptyProduct()` из файла с
 * `"use client"`, падала «it can only be rendered as a Component». Правило общее —
 * чистая мелочь, нужная обеим сторонам, живёт в своём модуле. Живой прогон DN поймал
 * ровно это (500 на `/cabinet/mini/new`).
 */
export type MiniFormValues = {
  title: string;
  description: string;
  categoryKey: string;
  unit: string;
  quantity: string;
  price: string;
  currency: string;
  negotiable: boolean;
  handover: string[];
  zoneLat: number | null;
  zoneLon: number | null;
  zoneLabel: string;
  radiusKm: number;
  termDays: number;
  photos: string[];
  videoUrl: string | null;
  homeFoodAck: boolean;
};

export function emptyMiniValues(): MiniFormValues {
  return {
    title: "",
    description: "",
    categoryKey: "food",
    unit: "pcs",
    quantity: "",
    price: "",
    currency: "EUR",
    negotiable: false,
    handover: ["pickup"],
    zoneLat: null,
    zoneLon: null,
    zoneLabel: "",
    radiusKm: 5,
    termDays: 14,
    photos: [],
    videoUrl: null,
    homeFoodAck: false,
  };
}
