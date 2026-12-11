"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Закреплённая снизу полоса, которая появляется, **когда блок цены ушёл с экрана**
 * (слайс FV).
 *
 * До него `BuyBox` и `BuyBar` были видны одновременно: на живой карточке цена и кнопка
 * «Записаться» стояли дважды подряд, и какая из двух главная — человек не понимал
 * (правило CV «один факт — одно место»).
 *
 * Следим за блоком цены по его `id`, а не по прокрутке в пикселях: высота блока зависит
 * от режима цены, кэшбэка и монет, и вписанное число разошлось бы с живой вёрсткой.
 * Браузер без `IntersectionObserver` показывает полосу всегда — так было до слайса.
 */
export function StickyReveal({
  watchId,
  children,
}: {
  watchId: string;
  children: React.ReactNode;
}) {
  const [shown, setShown] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const target = document.getElementById(watchId);
    if (!target || typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) =>
        // Полоса появляется, когда блок цены **уехал вверх**, а не просто «его не
        // видно»: до него ещё не долистали, и вторая кнопка в этот момент — тот же
        // спор двух кнопок, от которого слайс и уходит (поймано живым прогоном).
        setShown(!entry.isIntersecting && entry.boundingClientRect.top < 0),
      { threshold: 0 },
    );
    io.observe(target);
    return () => io.disconnect();
  }, [watchId]);

  return (
    <div
      ref={ref}
      aria-hidden={!shown}
      className={`transition-opacity duration-150 ${shown ? "opacity-100" : "pointer-events-none opacity-0"}`}
    >
      {children}
    </div>
  );
}
