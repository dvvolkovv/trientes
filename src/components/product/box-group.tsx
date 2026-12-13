"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Поведение ящиков карточки (слайс FY): открыт ровно один, и якорь открывает свой.
 *
 * Надстройка над нативными `<details>`, а не их замена: без JavaScript ящики всё равно
 * раскрываются, просто по несколько сразу. Поэтому здесь нет ни состояния React, ни
 * второй копии списка ящиков — только DOM той же страницы.
 *
 * `toggle` **не всплывает**, поэтому слушаем его в фазе перехвата; иначе обработчик на
 * контейнере не узнал бы об открытии вовсе.
 */
export function BoxGroup({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const boxes = () => Array.from(root.querySelectorAll<HTMLDetailsElement>("details[data-card-box]"));

    const closeOthers = (keep: HTMLDetailsElement) => {
      for (const d of boxes()) if (d !== keep && d.open) d.open = false;
    };

    const onToggle = (e: Event) => {
      const d = e.target as HTMLDetailsElement;
      if (d instanceof HTMLDetailsElement && d.hasAttribute("data-card-box") && d.open) closeOthers(d);
    };

    /**
     * Адресный вход: `#schedule` из главного действия, `#reviews` из кабинета продавца.
     * Свёрнутый ящик браузер к себе не прокрутит — открываем сами и ведём к нему.
     */
    const openByHash = (smooth: boolean) => {
      const id = decodeURIComponent(window.location.hash.replace("#", ""));
      if (!id) return;
      const target = boxes().find((d) => d.id === id);
      if (!target) return;
      target.open = true;
      closeOthers(target);
      target.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
    };

    /**
     * Ссылка на уже открытый якорь `hashchange` не вызывает — ловим сам клик. Иначе
     * кнопка «Где купить» второй раз не делала бы ничего (дефект класса BG).
     */
    const onClick = (e: MouseEvent) => {
      const link = (e.target as HTMLElement | null)?.closest?.("a[href^='#']") as HTMLAnchorElement | null;
      if (!link) return;
      const id = decodeURIComponent(link.getAttribute("href")!.slice(1));
      const target = boxes().find((d) => d.id === id);
      if (!target) return;
      e.preventDefault();
      target.open = true;
      closeOthers(target);
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      history.replaceState(null, "", `#${id}`);
    };

    root.addEventListener("toggle", onToggle, true);
    document.addEventListener("click", onClick);
    window.addEventListener("hashchange", () => openByHash(true));
    openByHash(false);
    return () => {
      root.removeEventListener("toggle", onToggle, true);
      document.removeEventListener("click", onClick);
    };
  }, []);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
