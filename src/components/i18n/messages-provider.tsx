"use client";

import { useEffect, useState } from "react";
import { NextIntlClientProvider } from "next-intl";

/**
 * Словарь браузера: срез страницы сразу, остальное — следом.
 *
 * Зачем. Разметка первой страницы несёт только области её маршрута (слайс GO:
 * прежде на главную ехали строки мастера паспорта и кабинета продавца — 900 КБ
 * из 2,4 МБ). Но раскладка при клиентской навигации **не перерисовывается**, и
 * этот срез застывал на той странице, с которой человек вошёл: переход
 * «Кабинет → Редактировать профиль» показывал 48 путей ключей вместо подписей
 * (живой замер 19.12.2026).
 *
 * Поэтому сразу после отрисовки догружаем полный клиентский словарь одним
 * файлом с вечным кэшем (версия стоит в адресе) — дальше любые переходы
 * работают, а вес первой страницы остаётся прежним.
 *
 * Отказ загрузки ничего не ломает: остаёмся со срезом, то есть ровно с тем,
 * что было до этой правки (fail-open — правило капчи AR, «дверь не запираем»).
 * Загруженное держим в переменной модуля: перемонтирование провайдера (смена
 * языка) второго запроса не делает.
 */

const LOADED = new Map<string, Record<string, unknown>>();

export function MessagesProvider({
  locale,
  initial,
  url,
  children,
}: {
  locale: string;
  initial: Record<string, unknown>;
  url: string;
  children: React.ReactNode;
}) {
  // Первый рендер — ровно то, что отдал сервер: иначе разметка клиента
  // разойдётся с серверной (урок BY о гидратации).
  const [messages, setMessages] = useState<Record<string, unknown>>(
    () => LOADED.get(url) ?? initial,
  );

  useEffect(() => {
    const ready = LOADED.get(url);
    if (ready) {
      setMessages(ready);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) return;
        const full = (await res.json()) as Record<string, unknown>;
        LOADED.set(url, full);
        if (alive) setMessages(full);
      } catch {
        // Молчим нарочно: срез на экране уже есть, а падать из-за словаря,
        // который лишь дополняет имеющийся, не из-за чего.
      }
    })();
    return () => {
      alive = false;
    };
  }, [url]);

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      {children}
    </NextIntlClientProvider>
  );
}
