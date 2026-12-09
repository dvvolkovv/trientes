/**
 * Сборка входа для `passportLevel` из строки паспорта. Одно место на все три двери —
 * публичная страница, кабинет и проверка перед публикацией (слайс DH): считай уровень
 * по трём разным наборам полей, и бейдж покупателю разошёлся бы со списком недостающего
 * у продавца.
 *
 * Фото и документы считаются по тем же правилам, по которым их показывает страница:
 * строка не из нашей загрузки кадром не является (`/uploads/products/`).
 */
import type { LevelInput } from "@/lib/products/level";
import type { AttrValue } from "@/lib/products/templates";

export type ProductLevelRow = {
  kind: string;
  category: string;
  name: string;
  description: string | null;
  usage: string | null;
  manufacturerName: string | null;
  ownerCompanyId: string | null;
  attributes: unknown;
  photos: unknown;
  documents: unknown;
};

const OWN_MEDIA = "/uploads/products/";

function ownMediaCount(raw: unknown): number {
  if (!Array.isArray(raw)) return 0;
  return raw.filter((row) => {
    const url = (row as { url?: unknown })?.url;
    return typeof url === "string" && url.startsWith(OWN_MEDIA);
  }).length;
}

export function attributesOf(raw: unknown): AttrValue[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Record<string, unknown>[])
    .filter((r) => r && typeof r.key === "string" && typeof r.value === "string")
    .map((r) => ({
      key: String(r.key),
      value: String(r.value),
      unit: typeof r.unit === "string" ? r.unit : undefined,
    }));
}

export function levelInputOf(product: ProductLevelRow, attestations = 0): LevelInput {
  return {
    kind: product.kind,
    category: product.category,
    name: product.name,
    description: product.description ?? "",
    photoCount: ownMediaCount(product.photos),
    documentCount: ownMediaCount(product.documents),
    usage: product.usage,
    // Происхождение: хозяин забрал паспорт или производитель назван словами.
    hasOrigin: Boolean(product.ownerCompanyId || product.manufacturerName),
    attributes: attributesOf(product.attributes),
    // Живые подтверждения экспертов (слайс FD). Считает их вызывающий: число приходит из
    // базы, а не из полей паспорта, и пересчитывать его на каждый набранный знак незачем.
    attestations,
  };
}
