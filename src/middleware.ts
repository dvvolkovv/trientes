import createIntlMiddleware from "next-intl/middleware";
import type { NextRequest } from "next/server";
import { SUPPORTED_LOCALES, DEFAULT_LOCALE } from "@/lib/locales";

// Auth gating (logged-in check + admin role check) is handled in server-side
// layouts (src/app/[locale]/admin/layout.tsx etc.) — they have DB access via
// Prisma, which the edge runtime middleware does not. Trying to validate
// database-strategy sessions in middleware causes "Invalid Compact JWE"
// errors because the session cookie is a UUID, not a JWT.
const intlMiddleware = createIntlMiddleware({
  locales: [...SUPPORTED_LOCALES],
  defaultLocale: DEFAULT_LOCALE,
  localePrefix: "always",
});

/**
 * Путь запроса — в заголовки **запроса**, чтобы корневая раскладка выбрала по
 * нему, какие области словаря уедут в браузер (`src/lib/i18n/client-messages.ts`).
 *
 * Своего способа узнать адрес у раскладки нет: она стоит выше страницы и
 * параметров маршрута не получает. Заголовок кладётся протоколом самого Next
 * (`x-middleware-request-*` плюс перечень имён в `x-middleware-override-headers`
 * — см. `next/dist/server/web/spec-extension/response.js`), потому что
 * `NextResponse.next({ request })` здесь невозможен: ответ уже собрал
 * локальный мидлвар, и пересоздать его значило бы потерять его cookie и
 * переадресацию. Протокол внутренний: сломается — заголовка не будет, набор
 * станет неизвестен, и словарь уедет целиком, как до этой правки.
 */
export default function middleware(request: NextRequest) {
  const response = intlMiddleware(request);
  response.headers.set("x-middleware-request-x-pathname", request.nextUrl.pathname);
  const overridden = response.headers.get("x-middleware-override-headers");
  response.headers.set(
    "x-middleware-override-headers",
    overridden ? `${overridden},x-pathname` : "x-pathname",
  );
  return response;
}

export const config = {
  // Excludes:
  // - api / _next / _vercel internals
  // - anything with a dot (static assets, robots.txt, sitemap.xml, robots/sitemap.txml routes)
  // - root-level Next.js metadata file routes (opengraph-image, twitter-image,
  //   icon, apple-icon, manifest) so the i18n middleware doesn't 307 them to
  //   /en/opengraph-image, which doesn't exist as a route.
  // - /01/<GTIN> — GS1 Digital Link (ТЗ 16.3, слайс EM). Адрес печатают в QR-коде на
  //   упаковке, он не наш и языкового отрезка не имеет по стандарту: пропусти его через
  //   локальный мидлвар, и он уехал бы на /en/01/… , которого как маршрута нет.
  matcher: ["/((?!api|_next|_vercel|01/|opengraph-image|twitter-image|icon|apple-icon|manifest|.*\\..*).*)"],
};
