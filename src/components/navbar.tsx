import Image from "next/image";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { auth, signOut } from "@/auth";
import { LocaleSwitcher } from "./locale-switcher";
import { CurrencySwitcher } from "./currency-switcher";
import { MobileNav } from "./mobile-nav";
import { GlobalSearch } from "./global-search";
import { getCurrency } from "@/lib/get-currency";
import { dexHref } from "@/lib/dex-link";
import { isStaffRole, type ViewerRole } from "@/lib/authz/policy";
import { LineIcon } from "@/components/icons/line-icon";

export async function Navbar() {
  const session = await auth();
  const locale = await getLocale();
  const t = await getTranslations("common");
  const currency = await getCurrency();
  const exchangeHref = dexHref(locale);
  // Сотруднику ссылка нужна так же, как владельцу: что ему видно внутри,
  // решают права по очередям.
  const isAdmin = isStaffRole(
    ((session?.user as { role?: string } | undefined)?.role ?? "USER") as ViewerRole,
  );
  const cabinetHref = `/${locale}/cabinet`;
  const cabinetLabel = t("cabinet");
  const showCabinetLink = !!session?.user;

  return (
    <header className="sticky top-0 z-30 backdrop-blur-md bg-[rgba(22,22,22,0.85)] border-b border-hairline">
      {/* Поля шапки на самом узком экране — 12 px, а не 24: при 280 px (iPhone 15
          с текстовым увеличением Safari) сорок восемь пикселей полей выталкивали
          знак за край, и страница ехала вбок. Поле ничего не сообщает, знак — да. */}
      <div className="max-w-[1600px] mx-auto px-3 sm:px-6 h-16 flex items-center gap-2 xl:gap-4">
        <MobileNav>
          <nav className="flex flex-col mt-2 mb-6">
            <Link
              href={`/${locale}`}
              className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
            >
              {t("coins")}
            </Link>
            <Link
              href={`/${locale}/exchanges`}
              className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
            >
              {t("exchanges")}
            </Link>
            <Link
              href={`/${locale}/markets`}
              className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
            >
              {t("markets")}
            </Link>
            <Link
              href={`/${locale}/compare`}
              className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
            >
              {t("compare")}
            </Link>
            <a
              href={exchangeHref}
              className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
            >
              {t("exchange")}
            </a>
            <Link
              href={`/${locale}/fintech`}
              className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
            >
              {t("fintech")}
            </Link>
            <Link
              href={`/${locale}/companies`}
              className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
            >
              {t("companies")}
            </Link>
            <Link
              href={`/${locale}/services`}
              className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
            >
              {t("services")}
            </Link>
            <Link
              href={`/${locale}/products`}
              className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
            >
              {t("products")}
            </Link>
            {/* Каталог специалистов (слайс DC). Стоит среди публичных каталогов:
                плитка кабинета есть только у вошедшего, а мастера нужны и гостю. */}
            <Link
              href={`/${locale}/pro`}
              className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
            >
              {t("specialists")}
            </Link>
            {showCabinetLink ? (
              <Link
                href={cabinetHref}
                className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
              >
                {cabinetLabel}
              </Link>
            ) : (
              <Link
                href={`/${locale}/business`}
                className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
              >
                {t("business")}
              </Link>
            )}
            <Link
              href={`/${locale}/watchlist`}
              className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
            >
              {t("watchlist")}
            </Link>
            <Link
              href={`/${locale}/request`}
              className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline transition-colors"
            >
              {t("request")}
            </Link>
            {isAdmin && (
              <Link
                href={`/${locale}/admin`}
                className="block py-3 text-base text-foreground hover:text-accent border-b border-hairline last:border-0 transition-colors"
              >
                {t("admin")}
              </Link>
            )}
          </nav>

          <div className="mb-6">
            <div className="text-[11px] font-medium uppercase tracking-[0.2em] text-muted mb-3">
              {t("settings")}
            </div>
            <div className="flex items-center gap-2">
              <CurrencySwitcher current={currency} />
              <LocaleSwitcher />
            </div>
          </div>

          <div className="mt-auto">
            {session?.user ? (
              <form
                action={async () => {
                  "use server";
                  await signOut({ redirectTo: `/${locale}` });
                }}
              >
                <button
                  type="submit"
                  className="w-full text-sm px-4 py-3 rounded-md font-medium uppercase tracking-wider text-muted hover:text-foreground border border-hairline hover:bg-card-alt transition-colors"
                >
                  {t("signOut")}
                </button>
              </form>
            ) : (
              <Link
                href={`/${locale}/login`}
                className="block w-full text-center text-sm px-4 py-3 rounded-full font-semibold uppercase tracking-wider bg-blue text-blue-foreground transition-all hover:brightness-110"
              >
                {t("signIn")}
              </Link>
            )}
          </div>
        </MobileNav>

        <Link
          href={`/${locale}`}
          // `min-w-0` + перенос: знак с подписью «.ORG» не обязан помещаться в
          // одну строку на 280 px — он обязан не выталкивать страницу вбок.
          className="flex min-w-0 shrink items-center gap-2"
          aria-label={t("appName")}
        >
          <Image
            src="/logo.png"
            alt=""
            width={43}
            height={43}
            priority
            className="block"
          />
          {/* `min-w-0` обязателен: без него элемент флекса не сжимается ниже
              своего содержимого, и `truncate` не срабатывает вовсе. */}
          <span className="min-w-0 truncate text-[20px] font-bold tracking-[-0.02em] text-foreground">
            trientes
          </span>
          <span className="num text-[10px] font-medium uppercase tracking-[0.25em] px-1.5 py-0.5 rounded-sm text-accent border border-accent/40">
            .org
          </span>
        </Link>

        <a
          href={exchangeHref}
          className="hidden md:max-[1800px]:block hover:text-foreground transition-colors text-sm text-muted whitespace-nowrap shrink-0"
        >
          {t("exchange")}
        </a>

        {/* Промежутки раздаёт justify-evenly, а не фиксированный gap: запас шапки
            конечный (max-w-[1600px]), и у французской локали на промежуток
            остаётся меньше 8px — фиксированное значение, подобранное по
            русскому меню, выдавило бы её за край. shrink-0 оставлен, чтобы
            пункты никогда не сжимались ниже своей ширины. */}
        <nav className="hidden min-[1800px]:flex grow shrink-0 justify-evenly items-center gap-1 text-sm text-muted whitespace-nowrap">
          <Link
            href={`/${locale}`}
            className="hover:text-foreground transition-colors"
          >
            {t("coins")}
          </Link>
          <Link
            href={`/${locale}/exchanges`}
            className="hover:text-foreground transition-colors"
          >
            {t("exchanges")}
          </Link>
          <Link
            href={`/${locale}/markets`}
            className="hover:text-foreground transition-colors"
          >
            {t("markets")}
          </Link>
          <Link
            href={`/${locale}/compare`}
            className="hover:text-foreground transition-colors"
          >
            {t("compare")}
          </Link>
          <a href={exchangeHref} className="hover:text-foreground transition-colors">
            {t("exchange")}
          </a>
          <Link
            href={`/${locale}/fintech`}
            className="hover:text-foreground transition-colors"
          >
            {t("fintech")}
          </Link>
          <Link
            href={`/${locale}/companies`}
            className="hover:text-foreground transition-colors"
          >
            {t("companies")}
          </Link>
          <Link
            href={`/${locale}/services`}
            className="hover:text-foreground transition-colors"
          >
            {t("services")}
          </Link>
          <Link
            href={`/${locale}/products`}
            className="hover:text-foreground transition-colors"
          >
            {t("products")}
          </Link>
          <Link
            href={`/${locale}/pro`}
            className="hover:text-foreground transition-colors"
          >
            {t("specialists")}
          </Link>
          {showCabinetLink ? (
            <Link
              href={cabinetHref}
              className="hover:text-foreground transition-colors"
            >
              {cabinetLabel}
            </Link>
          ) : (
            <Link
              href={`/${locale}/business`}
              className="hover:text-foreground transition-colors"
            >
              {t("business")}
            </Link>
          )}
          <Link
            href={`/${locale}/watchlist`}
            className="hover:text-foreground transition-colors"
          >
            {t("watchlist")}
          </Link>
          <Link
            href={`/${locale}/request`}
            className="hover:text-foreground transition-colors"
          >
            {t("request")}
          </Link>
          {isAdmin && (
            <Link
              href={`/${locale}/admin`}
              className="hover:text-foreground transition-colors"
            >
              {t("admin")}
            </Link>
          )}
        </nav>

        {/* Кабинет на телефоне (слайс FW). Жалоба владельца дословно: «непонятно, как
            оттуда выходить — приходится через аккордеон сверху». До слайса шапка на
            узком экране не показывала ничего, кроме знака и бургера: кабинет, поиск и
            вход жили только в меню. Ссылка в бургере остаётся — это другой путь, а не
            дубль решения. */}
        <div className="ms-auto flex md:hidden items-center shrink-0">
          {session?.user ? (
            <Link
              href={cabinetHref}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-hairline bg-card-alt px-3 text-[13px] font-medium"
            >
              <LineIcon name="user" className="h-4 w-4" />
              <span className="max-[359px]:hidden">{cabinetLabel}</span>
            </Link>
          ) : (
            <Link
              href={`/${locale}/login`}
              className="inline-flex min-h-11 items-center rounded-full bg-blue px-3.5 text-[13px] font-semibold uppercase tracking-wider text-blue-foreground"
            >
              {t("signIn")}
            </Link>
          )}
        </div>

        <div className="ms-auto hidden md:flex items-center gap-2 shrink-0 whitespace-nowrap">
          <div className="w-[214px] min-[1800px]:w-[150px] shrink-0">
            <GlobalSearch />
          </div>
          <div className="hidden lg:flex items-center gap-2">
            <CurrencySwitcher current={currency} />
            <LocaleSwitcher />
          </div>
          <div className="hidden lg:flex items-center">
            {session?.user ? (
              <form
                action={async () => {
                  "use server";
                  await signOut({ redirectTo: `/${locale}` });
                }}
              >
                <button
                  type="submit"
                  className="text-xs px-3 py-1.5 rounded-md font-medium uppercase tracking-wider text-muted hover:text-foreground transition-colors"
                >
                  {t("signOut")}
                </button>
              </form>
            ) : (
              <Link
                href={`/${locale}/login`}
                className="ms-2 text-xs px-4 py-1.5 rounded-full font-semibold uppercase tracking-wider bg-blue text-blue-foreground transition-all hover:brightness-110 whitespace-nowrap shrink-0"
              >
                {t("signIn")}
              </Link>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
