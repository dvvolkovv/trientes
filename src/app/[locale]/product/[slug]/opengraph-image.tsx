import { ImageResponse } from "next/og";
import { ogLogoSource } from "@/lib/og-logo";
import { readProductBySlug, firstPhotoUrl } from "@/lib/products/read";
import { readProductOffers } from "@/lib/products/offers-read";
import { hasPublicPrice } from "@/lib/products/price-modes";

export const runtime = "nodejs";
export const alt = "Trientes product passport";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/**
 * Превью карточки товара для соцсетей и мессенджеров (ТЗ WPP 23.2: «ссылка на карточку с
 * красивым превью — фото, название, цена»), слайс ET. До него пересланная ссылка на
 * паспорт показывала общую картинку сайта.
 *
 * Три решения:
 * - **фото читается с диска** (`ogLogoSource`, CQ): satori относительного адреса не
 *   знает, а веб, спрашивающий себя по своему же адресу, — лишняя точка отказа ровно
 *   там, где картинку ждёт чужой паук;
 * - **цена только публичная** (`hasPublicPrice`, ER): у договорной и «по запросу» её нет
 *   вовсе, и базовую цену продавца подставлять нельзя — он её покупателю не обещал;
 * - **у невидимого паспорта превью общее**: черновик (DH), снятый надзором и слитый дубль
 *   снаружи не существуют, и показывать их содержимое в мессенджере тем более незачем.
 */
export default async function Image({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { slug } = await params;
  const product = await readProductBySlug(slug).catch(() => null);
  const visible = Boolean(product && product.publishedAt && !product.suspendedAt && !product.mergedIntoId);

  const name = visible && product ? product.name : "Trientes";
  const brand = visible && product ? (product.brand ?? product.manufacturerName ?? null) : null;
  const photo = visible && product ? await ogLogoSource(firstPhotoUrl(product.photos)) : null;

  // Цена ведущего предложения — та же выборка, что рисует блок цены на карточке: второй
  // набор правил видимости разошёлся бы с первым (урок BX).
  let price: string | null = null;
  if (visible && product) {
    const offers = await readProductOffers(product.id).catch(() => null);
    const first = offers?.offers[0] ?? null;
    if (first && hasPublicPrice(first.priceMode)) {
      // Две цифры после запятой: «9.5 EUR» читается как обрезанное число, а не как
      // деньги. Разделители английские — картинка одна на все языки (решение AU).
      price = `${first.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${first.currency}`;
    }
  }

  return new ImageResponse(
    (
      <div
        style={{
          height: "100%", width: "100%", display: "flex", flexDirection: "column",
          background: "linear-gradient(135deg, #0a0a0a 0%, #161616 100%)",
          color: "#fafafa", padding: "64px 72px", fontFamily: "system-ui, sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "16px", marginBottom: "40px" }}>
          <div
            style={{
              width: 36, height: 36, borderRadius: 8, background: "#FE5C04",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontWeight: 800, fontSize: 22, color: "#0a0a0a",
            }}
          >
            T
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, letterSpacing: "-0.01em", display: "flex" }}>
            <span>trientes</span>
            <span style={{ color: "#FE5C04" }}>.org</span>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "48px", marginBottom: "auto" }}>
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
            <img src={photo} width={300} height={300} style={{ borderRadius: 24, objectFit: "cover" }} />
          ) : (
            <div
              style={{
                width: 300, height: 300, borderRadius: 24, background: "#1f1f1f",
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 120, fontWeight: 800, color: "#8b8b8b",
              }}
            >
              {name[0]?.toUpperCase() ?? "?"}
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", maxWidth: 680 }}>
            <div style={{ fontSize: 22, color: "#9b9b9b", textTransform: "uppercase", letterSpacing: "0.16em", marginBottom: 10 }}>
              {brand ?? "Product passport"}
            </div>
            <div
              style={{
                fontSize: name.length > 42 ? 52 : 68,
                fontWeight: 800, letterSpacing: "-0.03em", lineHeight: 1.05,
              }}
            >
              {name.slice(0, 90)}
            </div>
            {price ? (
              <div style={{ fontSize: 46, fontWeight: 800, color: "#FE5C04", marginTop: 22 }}>{price}</div>
            ) : null}
          </div>
        </div>
      </div>
    ),
    { ...size },
  );
}
