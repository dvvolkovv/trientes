import type { MetadataRoute } from "next";

/**
 * Описание приложения для установки на телефон (слайс GW, ТЗ «Мобильная версия»).
 *
 * Манифест **один на сайт и без отрезка локали**: `start_url: "/"` отдаётся мидлвару,
 * и приложение открывается на языке человека, а не на том, с которого его поставили.
 * По той же причине здесь нет `shortcuts`: у каждого нашего адреса обязателен отрезок
 * локали, и ярлык пришлось бы прибить к одному языку.
 *
 * `display: "standalone"`, а не `fullscreen`: часы, сеть и заряд человеку нужны —
 * это не игра. `theme_color` совпадает с фоном шапки, иначе над ней на Android
 * висела бы чужая полоса.
 *
 * Значки собирает `scripts/make-app-icons.ts` из того же знака, что стоит значком
 * вкладки. Два вида не взаимозаменяемы: `any` система рисует как есть, `maskable`
 * обрезает своей формой, и у него знак вписан в безопасную зону 80 %.
 *
 * Заставок iOS (`apple-touch-startup-image`) здесь нет намеренно: это десяток картинок
 * под размеры устройств, которые устареют с первым новым iPhone; Android строит
 * заставку сам из значка и цветов.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Trientes",
    short_name: "Trientes",
    description:
      "Crypto navigator, catalogue and business cabinet: pay with crypto nearby, earn cashback, run your shop.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#161616",
    theme_color: "#161616",
    categories: ["business", "finance", "shopping"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
