import { getTranslations } from "next-intl/server";
import { asProductSocials, socialLabel } from "@/lib/products/socials";
import { safeHttpUrl } from "@/lib/safe-url";

/**
 * Ссылки бренда на карточке покупателя (ТЗ WPP 23.2, слайс ET).
 *
 * Логотипов соцсетей не рисуем: чужие товарные знаки, а самодельный глиф хуже отсутствия
 * (разбор CV) — метка это имя сети словами, у незнакомого домена сам хост.
 *
 * `rel="nofollow noopener noreferrer"` и `target="_blank"`: паспорт заводит любое
 * залистованное предприятие, и открытая ферма ссылок нам не нужна (правило BG), а
 * уходить с карточки насовсем человек не просил.
 */
export async function BrandLinks({
  website,
  socials,
}: {
  website: string | null;
  socials: unknown;
}) {
  const site = safeHttpUrl(website);
  const rows = asProductSocials(socials);
  if (!site && rows.length === 0) return null;
  const t = await getTranslations("products");
  const CHIP =
    "inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md bg-card border border-hairline text-[13px] hover:bg-bg-tint";
  return (
    <div className="mb-4">
      <p className="text-[11px] uppercase tracking-[0.14em] text-muted mb-2">{t("brandLinks")}</p>
      <ul className="flex flex-wrap gap-2">
        {site ? (
          <li>
            <a href={site} target="_blank" rel="nofollow noopener noreferrer" className={CHIP}>
              {t("brandSite")}
            </a>
          </li>
        ) : null}
        {rows.map((row) => (
          <li key={row.url}>
            <a href={row.url} target="_blank" rel="nofollow noopener noreferrer" className={CHIP}>
              {socialLabel(row)}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
