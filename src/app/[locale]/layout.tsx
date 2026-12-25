import { Suspense } from "react";
import { headers } from "next/headers";
import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Noto_Sans_Arabic, Noto_Sans_Hebrew } from "next/font/google";
import { hasLocale } from "next-intl";
import { setRequestLocale, getMessages, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { SUPPORTED_LOCALES, localeDir, type Locale } from "@/lib/locales";
import { namespacesForPathname, pickNamespaces } from "@/lib/i18n/client-messages";
import { clientDictionaryUrl } from "@/lib/i18n/client-dictionary";
import { MessagesProvider } from "@/components/i18n/messages-provider";
import { PendingFavorite } from "@/components/pending-favorite";
import { OfflineQueueFlusher } from "@/components/offline/queue-flusher";
import { ServiceWorkerRegistrar } from "@/components/offline/sw-registrar";
import { ThemeProvider } from "@/components/theme-provider";
import { CountryNamesProvider } from "@/components/common/country-names";
import { countryNames } from "@/lib/country-label";
import { Navbar } from "@/components/navbar";
import { Footer } from "@/components/footer";
import { BottomTabs } from "@/components/bottom-tabs";
import { auth } from "@/auth";
import { dexHref } from "@/lib/dex-link";
import { AnalyticsTracker } from "@/components/analytics-tracker";
import "../globals.css";

const inter = Inter({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700", "800", "900"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jetbrains",
  display: "swap",
});

/**
 * Арабская графика: Inter подключён латинским подмножеством и арабских глифов не знает
 * вовсе, то есть арабский текст отрисовался бы запасным шрифтом системы. Шрифт грузится
 * всегда (next/font кладёт его в сборку), но применяется только при `dir="rtl"` —
 * латинским языкам он ничего не меняет.
 */
const notoArabic = Noto_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-arabic",
  display: "swap",
});

/**
 * Еврейская графика (слайс IX): та же беда, что у арабского, — Inter еврейских букв не
 * знает. Применяется своей цепочкой по языку (`html[lang="he"]` в globals.css), а не общей
 * цепочкой правого письма: буквы берутся отсюда, цифры и латиница — из Inter.
 */
const notoHebrew = Noto_Sans_Hebrew({
  subsets: ["hebrew"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-hebrew",
  display: "swap",
});

const SITE = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

export function generateStaticParams() {
  return SUPPORTED_LOCALES.map((locale) => ({ locale }));
}

/**
 * Заголовок и описание страницы — на языке страницы.
 *
 * Корневой `app/layout.tsx` стоит выше отрезка локали и языка не знает, поэтому
 * его заголовок уходил английским во все одиннадцать языков: в выдаче поиска и
 * в превью ссылки японец видел английскую строку. Здесь заголовок читается из
 * того же файла переводов, что и остальной интерфейс, а число языков берётся из
 * `SUPPORTED_LOCALES` — вписанное руками оно уже разошлось со списком.
 *
 * Чего здесь **нет** и быть не должно: `alternates`. Метаданные раскладки
 * наследует каждая страница под ней, и canonical раскладки объявил бы
 * `/sk/markets` дубликатом `/sk` — живой прогон это и показал. Ссылки на
 * переводы живут у самой страницы: у главной — ниже, у остальных — в
 * `sitemap.xml`, который строит их из `SUPPORTED_LOCALES`.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(SUPPORTED_LOCALES, locale)) return {};
  const t = await getTranslations({ locale, namespace: "common.meta" });
  const title = t("title");
  const description = t("description", { count: SUPPORTED_LOCALES.length });
  return {
    // Эти три поля стояли в корневой раскладке, пока она была (слайс FH увёл её под
    // отрезок локали, чтобы у `<html>` появились `lang` и `dir`). Корневого
    // `canonical` здесь нет намеренно: метаданные раскладки наследует каждая страница,
    // и он объявил бы дубликатом главной всё, у чего нет своих метаданных.
    metadataBase: new URL(SITE),
    applicationName: "Trientes",
    // Установка на телефон (слайс GW). Манифест один на сайт и без отрезка локали:
    // `start_url: "/"` отдаётся мидлвару, и приложение открывается на языке человека.
    // `appleWebApp` — то же самое для iOS, где манифест читается лишь наполовину:
    // полноэкранный режим и подпись значка там задаются своими метатегами.
    manifest: "/manifest.webmanifest",
    appleWebApp: { capable: true, title: "Trientes", statusBarStyle: "black-translucent" },
    robots: {
      index: true,
      follow: true,
      googleBot: { index: true, follow: true, "max-image-preview": "large" },
    },
    // `absolute`, а не строка и не `default`: и то и другое корневой шаблон
    // «%s · Trientes» прогонял через себя, и заголовок главной читался
    // «Trientes — … · Trientes». Шаблон объявлен тут же — он нужен страницам ниже,
    // у которых заголовок свой.
    title: { absolute: title, template: "%s · Trientes" },
    description,
    openGraph: { type: "website", siteName: "Trientes", url: SITE, title, description, locale },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(SUPPORTED_LOCALES, locale)) notFound();
  setRequestLocale(locale as Locale);
  const all = await getMessages();
  // В разметку уезжают области этой страницы, а не словарь целиком: прежде на
  // главную ехали строки мастера паспорта и кабинета продавца — 900 КБ из 2,4 МБ
  // (замер 17.12.2026). Путь приходит заголовком от мидлвара; он неизвестен —
  // отдаём всё (`src/lib/i18n/client-messages.ts`).
  //
  // Остальное догружает `MessagesProvider` сразу после отрисовки: раскладка при
  // клиентской навигации не перерисовывается, и один срез на весь сеанс оставлял
  // пути ключей на экране при любом переходе вглубь.
  const pathname = (await headers()).get("x-pathname");
  const clientNamespaces = namespacesForPathname(pathname);
  const messages = clientNamespaces ? pickNamespaces(all, clientNamespaces) : all;
  const dictionaryUrl = await clientDictionaryUrl(locale as Locale);
  const dir = localeDir(locale);
  // Нижней панели нужно знать одно: вошёл ли человек (у гостя пятая вкладка —
  // вход). Сессия тут уже читается шапкой, второго запроса это не добавляет.
  const session = await auth();
  const signedIn = !!session?.user;

  // Это корневая раскладка: `<html>` и `<body>` стоят здесь, потому что только под
  // отрезком локали известны язык и направление письма. Документация Next это прямо
  // разрешает («The root layout can be under a dynamic segment… `app/[lang]/layout.js`»),
  // а обёртка внутри `<body>` не годилась бы: карточка точки и оверлей баннера рисуются
  // порталом в `document.body` и обёртку не наследуют.
  return (
    <html
      lang={locale}
      dir={dir}
      suppressHydrationWarning
      className={`${inter.variable} ${jetbrains.variable} ${notoArabic.variable} ${notoHebrew.variable}`}
    >
      <body className="font-sans antialiased">
        <ThemeProvider
          attribute="class"
          defaultTheme="dark"
          enableSystem={false}
          forcedTheme="dark"
          disableTransitionOnChange
        >
          <MessagesProvider locale={locale} initial={messages} url={dictionaryUrl}>
            {/*
              Имена стран считает сервер и отдаёт картой: у Node и у браузера
              свои версии ICU, и у части стран имена расходятся — для React это
              ошибка гидратации, для человека два разных имени одной страны на
              одном экране (разбор `src/lib/country-label.ts`).
            */}
            <CountryNamesProvider names={countryNames(locale)}>
            {/*
              Отступ снизу — на высоту нижней панели (`--tabbar-h`): панель
              `fixed`, и без отступа она накрывала бы подвал (слайс GW).
            */}
            <div
              className="min-h-screen flex flex-col"
              style={{ paddingBottom: "var(--tabbar-h)" }}
            >
              <Navbar />
              <div className="flex-1">{children}</div>
              <Footer />
            </div>
            <BottomTabs
              locale={locale}
              signedIn={signedIn}
              exchangeHref={dexHref(locale)}
            />
            {signedIn ? <PendingFavorite /> : null}
            {signedIn ? <OfflineQueueFlusher /> : null}
            <ServiceWorkerRegistrar />
            <Suspense fallback={null}>
              <AnalyticsTracker locale={locale} />
            </Suspense>
            </CountryNamesProvider>
          </MessagesProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
