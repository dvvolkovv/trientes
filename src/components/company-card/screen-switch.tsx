"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { documentDir, swipeStep } from "@/lib/direction";
import { LineIcon } from "@/components/icons/line-icon";
import {
  claimsScreenSwipe,
  nextCompanyScreen,
  type CompanyScreen,
} from "@/lib/company-screens";

/**
 * Знаки полосы — линейные, как у нижней панели вкладок рядом (слайс GW): эмодзи
 * над самой панелью читались как два разных языка на одном экране (решение GU).
 */
const ICON = { nav: "pin", card: "building", showcase: "bag" } as const;

/**
 * Переключатель трёх экранов предприятия: навигатор — карточка — витрина
 * (ТЗ от 29.11.2026, § 10).
 *
 * Две двери к одному переходу нарочно: свайп очевиден не всем (так и сказано в
 * ТЗ), поэтому под ним стоит полоса кнопок высотой 48 px — порог пальца, правило
 * AN. Полоса на телефоне прижата к низу экрана, на компьютере идёт обычным рядом
 * над содержимым: там свайпа нет вовсе, и прилипшая к низу полоса только отняла
 * бы высоту.
 *
 * Жест слушается с корня документа (правило AK: карточка точки заедала, пока
 * обработчик висел на одной дорожке страниц), но порог здесь выше: тут уходит
 * целый адрес, а не страница внутри окна.
 */
export function CompanyScreenSwitch({
  screens,
  current,
  hrefs,
}: {
  screens: CompanyScreen[];
  current: CompanyScreen;
  /** Готовые адреса: их считает сервер одной функцией на все три экрана. */
  hrefs: Partial<Record<CompanyScreen, string>>;
}) {
  const t = useTranslations("companyScreens");
  const router = useRouter();
  const start = useRef<{ x: number; y: number } | null>(null);

  // Соседние экраны подгружаются заранее: свайп должен отвечать сразу, иначе
  // человек поведёт пальцем второй раз и уедет через два экрана.
  useEffect(() => {
    for (const screen of screens) {
      const href = hrefs[screen];
      if (href && screen !== current) router.prefetch(href);
    }
  }, [screens, hrefs, current, router]);

  useEffect(() => {
    function down(e: PointerEvent) {
      // Мышь жестов не делает: на компьютере есть кнопки, а перетаскивание
      // мышью по странице означает выделение текста.
      if (e.pointerType === "mouse") return;
      start.current = { x: e.clientX, y: e.clientY };
    }
    function up(e: PointerEvent) {
      const from = start.current;
      start.current = null;
      if (!from) return;
      const dx = e.clientX - from.x;
      const dy = e.clientY - from.y;
      if (!claimsScreenSwipe({ dx, dy })) return;
      const next = nextCompanyScreen(screens, current, swipeStep(dx, documentDir()));
      const href = next ? hrefs[next] : null;
      if (href) router.push(href);
    }
    window.addEventListener("pointerdown", down, { passive: true });
    window.addEventListener("pointerup", up, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointerup", up);
    };
  }, [screens, current, hrefs, router]);

  return (
    <nav
      aria-label={t("aria")}
      className="sticky bottom-[var(--tabbar-h)] z-30 -mx-4 mt-4 flex gap-2 border-t border-hairline bg-card/95 px-4 pb-2.5 pt-2.5 backdrop-blur md:static md:mx-0 md:mt-0 md:rounded-[18px] md:border md:bg-card md:px-3 md:pb-3"
      data-testid="company-screens"
    >
      {screens.map((screen) => {
        const href = hrefs[screen];
        const on = screen === current;
        const className = `flex h-12 flex-1 items-center justify-center gap-2 rounded-[14px] border text-[13px] font-semibold transition-colors ${
          on
            ? "border-accent bg-accent text-accent-foreground"
            : "border-hairline bg-card-alt text-muted-strong hover:border-accent/60"
        }`;
        if (!href || on) {
          return (
            <span key={screen} className={className} aria-current={on ? "page" : undefined}>
              <LineIcon name={ICON[screen]} className="h-4 w-4" />
              {t(screen)}
            </span>
          );
        }
        return (
          <Link key={screen} href={href} className={className}>
            <LineIcon name={ICON[screen]} className="h-4 w-4" />
            {t(screen)}
          </Link>
        );
      })}
    </nav>
  );
}
