import type { MetadataRoute } from "next";

const SITE = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

/** Закрытые разделы: вход, кабинет, админка, внутренние маршруты. */
const PRIVATE = ["/api/", "/admin/", "/cabinet", "/business/fintech", "/login", "/register"];

/**
 * Роботы, которым сайт закрыт целиком, и почему именно эти.
 *
 * Разбор живого лога 2 декабря: из 4199 машинных запросов за сутки **1427
 * сделали эти пятеро**, и взамен они не дали ни одного перехода живого человека
 * за две недели логов. Главное — не трафик, а чужой платный запас: страница
 * биржи дозаказывает свежие числа у CoinPaprika (у 448 бирж из 542 их в базе
 * нет вовсе), и обход каталога роботом стоит нам вызова на каждую страницу.
 * `KeenableBot` один съел 450 показов страниц бирж за двадцать часов.
 *
 * Что они дают по заявлению своих же владельцев: Majestic (`MJ12bot`) и Semrush
 * — ссылочные базы на продажу, то есть нашу разметку покупают конкуренты;
 * `Amazonbot` — свой поиск, переходов с него нет; `DotBot` (Moz) — то же;
 * `KeenableBot` — малоизвестный ИИ-скрапер без ссылок в ответах.
 *
 * Поисковики (Google, Bing, Yandex, DuckDuckGo, Applebot) и **ИИ-поиск,
 * который даёт ссылку** (`GPTBot`/`OAI-SearchBot`, `PerplexityBot`, `ClaudeBot`)
 * не закрыты сознательно: сайт молодой, и запрет обхода — это запрет на будущие
 * переходы. Их расход мал: 31, 268, 36 и 5 запросов в сутки.
 *
 * `robots.txt` — просьба, а не запрет, и 3 декабря проверка по логу дала ответ:
 * SemrushBot и MJ12bot его читают и больше не ходят, а KeenableBot и Amazonbot
 * не читали его ни разу за две недели логов. Поэтому тем же пятерым nginx
 * отвечает 403 по подписи клиента (`conf.d/trientes-limits.conf`), а этот
 * список остаётся источником правды: расхождение ловит `tests/robots.test.ts`.
 */
export const BLOCKED = [
  "KeenableBot",
  "Amazonbot",
  "SemrushBot",
  "MJ12bot",
  "DotBot",
  "AhrefsBot",
  "Bytespider",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: PRIVATE },
      ...BLOCKED.map((userAgent) => ({ userAgent, disallow: "/" })),
    ],
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE,
  };
}
