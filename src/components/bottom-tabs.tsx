"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { LineIcon } from "@/components/icons/line-icon";
import { activeTab, tabHref, tabsFor } from "@/lib/ui/bottom-tabs";

/**
 * Нижняя панель вкладок (слайс GW). Видна только на телефоне: на широком экране
 * навигация живёт в шапке, и две одинаковые по смыслу полосы спорили бы.
 *
 * `z-40` — навигация, а не слой: полноэкранные слои (карточка точки `z-[60]`,
 * навигатор в полный экран `z-[55]`, оверлей баннера и сканер `z-[80]`, панорама
 * `z-[100]`) накрывают её сами, и прятать её по списку адресов не нужно.
 *
 * Высоту панель не задаёт сама: её держит переменная `--tabbar-h` в `globals.css`,
 * которую читают и отступ контента, и липкие полосы страниц (правило одного автора).
 */
export function BottomTabs({
  locale,
  signedIn,
  exchangeHref,
}: {
  locale: string;
  signedIn: boolean;
  exchangeHref: string;
}) {
  const t = useTranslations("common.tabs");
  const pathname = usePathname() || `/${locale}`;
  const tabs = tabsFor(signedIn);
  const active = activeTab(tabs, locale, pathname);

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-[rgba(22,22,22,0.96)] backdrop-blur-md md:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      aria-label={t("aria")}
    >
      <ul className="flex items-stretch">
        {tabs.map((tab) => {
          const href = tabHref(tab, locale, exchangeHref, pathname);
          const on = active === tab.key;
          const body = (
            <>
              <LineIcon
                name={tab.icon}
                className={`h-[22px] w-[22px] ${on ? "text-accent" : "text-muted"}`}
              />
              <span
                /* `leading-[1.35]`, а не `leading-tight`: у арабских букв хвосты
                   ниже базовой линии, и при плотной строке они срезаются. */
                className={`mt-0.5 block max-w-full truncate text-[10px] leading-[1.35] ${
                  on ? "text-accent" : "text-muted"
                }`}
              >
                {t(tab.label)}
              </span>
            </>
          );
          const cls =
            "flex h-14 w-full flex-col items-center justify-center px-1 transition-colors";
          return (
            <li key={tab.key} className="min-w-0 flex-1">
              {tab.external ? (
                <a href={href} className={cls}>
                  {body}
                </a>
              ) : (
                <Link href={href} className={cls} aria-current={on ? "page" : undefined}>
                  {body}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
