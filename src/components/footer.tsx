import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { auth } from "@/auth";

export async function Footer() {
  const t = await getTranslations("common");
  const locale = await getLocale();
  // Вошедшему «Войти» в подвале — неправда: он уже вошёл, и ссылка ведёт его
  // туда, откуда он только что пришёл. Полоса вкладок (слайс GW) эту пару уже
  // различает, а подвал о сеансе не спрашивал вовсе.
  const signedIn = Boolean((await auth())?.user);
  const year = new Date().getFullYear();

  return (
    <footer className="mt-20 bg-bg-tint border-t border-hairline">
      {/* Поля 16 px на самом узком экране: при 280 px сорок восемь пикселей полей
          не оставляли подвалу ширины, и страница ехала вбок (слайс BX). */}
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 md:px-12 xl:px-20 py-10 md:py-16">
        <div className="grid grid-cols-12 gap-x-6 gap-y-8 md:gap-8 [&>div]:min-w-0">
          {/* Brand + tagline */}
          <div className="col-span-12 md:col-span-5">
            <div className="flex items-baseline gap-2 mb-3">
              <span className="text-[18px] font-bold tracking-[-0.02em] text-foreground">
                trientes
              </span>
              <span className="num text-[10px] font-medium uppercase tracking-[0.25em] px-1.5 py-0.5 rounded-sm text-accent border border-accent/40">
                .org
              </span>
            </div>
            {/* `break-words`: на 280 px (iPhone 15 с текстовым увеличением
                Safari) адрес `trientes.com` одним словом распирал колонку, и вся
                страница уезжала вбок — та самая жалоба «одно на другое наезжает». */}
            {/* `overflow-wrap: anywhere`, а не `break-words`: второй разрешает
                перенос внутри слова, но **минимальную** ширину блока не уменьшает,
                и адрес `trientes.com` одним словом всё равно распирал колонку. */}
            <p className="text-[14px] leading-[1.6] max-w-[420px] text-muted [overflow-wrap:anywhere]">
              {t("tagline")} {t("footer.focus")}{" "}
              {/* Ссылка стоит целиком отдельной фразой, а не вставкой внутрь текста:
                  вставка требует `t.rich` и тега в самой строке перевода, а тег
                  прогон переводов не охраняет ничем — сломает его, и подвал выйдет
                  с голым «<link>» на четырнадцати языках. */}
              <Link
                href="https://trientes.com"
                className="underline hover:text-foreground transition-colors"
              >
                {t("footer.sibling")}
              </Link>
            </p>
          </div>

          {/* Markets */}
          <div className="col-span-6 md:col-span-2 min-w-0">
            <div className="text-[10px] uppercase tracking-[0.18em] mb-3 text-muted">
              {t("markets")}
            </div>
            <ul className="space-y-2 text-[14px] break-words">
              <li>
                <Link
                  href={`/${locale}`}
                  className="text-muted hover:text-foreground transition-colors"
                >
                  {t("coins")}
                </Link>
              </li>
              <li>
                <Link
                  href={`/${locale}/exchanges`}
                  className="text-muted hover:text-foreground transition-colors"
                >
                  {t("exchanges")}
                </Link>
              </li>
              <li>
                <Link
                  href={`/${locale}/watchlist`}
                  className="text-muted hover:text-foreground transition-colors"
                >
                  {t("watchlist")}
                </Link>
              </li>
            </ul>
          </div>

          {/* Account */}
          <div className="col-span-6 md:col-span-2 min-w-0">
            <div className="text-[10px] uppercase tracking-[0.18em] mb-3 text-muted">
              {t("footer.account")}
            </div>
            <ul className="space-y-2 text-[14px] break-words">
              <li>
                <Link
                  href={signedIn ? `/${locale}/cabinet` : `/${locale}/login`}
                  className="text-muted hover:text-foreground transition-colors"
                >
                  {signedIn ? t("cabinet") : t("signIn")}
                </Link>
              </li>
              <li>
                <Link
                  href={`/${locale}/settings`}
                  className="text-muted hover:text-foreground transition-colors"
                >
                  {t("settings")}
                </Link>
              </li>
              <li>
                <Link
                  href={`/${locale}/request`}
                  className="text-muted hover:text-foreground transition-colors"
                >
                  {t("request")}
                </Link>
              </li>
              {/* Портал разработчика (ТЗ ядра 16.3, слайс EM): открытый API паспорта
                  ищут снаружи, и дверь к нему — подвал, а не кабинет мерчанта. */}
              <li>
                <Link
                  href={`/${locale}/developers`}
                  className="text-muted hover:text-foreground transition-colors"
                >
                  {t("developers")}
                </Link>
              </li>
              {/* Права на медиа (ТЗ ядра 12.7, слайс EK): одна дверь на все поверхности —
                  правообладатель приходит со стороны, и в подвале её ищут первым делом. */}
              <li>
                <Link
                  href={`/${locale}/media-claim`}
                  className="text-muted hover:text-foreground transition-colors"
                >
                  {t("mediaClaim")}
                </Link>
              </li>
            </ul>
          </div>

          {/* Data */}
          <div className="col-span-12 md:col-span-3">
            <div className="text-[10px] uppercase tracking-[0.18em] mb-3 text-muted">
              {t("footer.data")}
            </div>
            <p className="text-[12px] leading-[1.6] text-muted">
              {t("footer.dataNote")}
            </p>
          </div>
        </div>

        <div className="mt-12 pt-6 flex flex-col items-start gap-2 md:flex-row md:items-center md:justify-between num text-[11px] uppercase tracking-[0.18em] text-muted border-t border-hairline">
          <div>
            &copy; {year} {t("appName")}
          </div>
          <div>v0.1.0 &middot; MMXXVI</div>
        </div>
      </div>
    </footer>
  );
}
