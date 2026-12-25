"use client";

import { useEffect } from "react";

/**
 * Регистрирует `/sw.js` у всех посетителей (слайс IW): прежде он ставился только по
 * подписке на пуш, и без неё открытый билет без сети не открывался вовсе. Сам рабочий
 * знает, что хранить (`public/sw.js`), — здесь только регистрация, в эффекте, а не при
 * отрисовке (урок BY о гидратации).
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Не зарегистрировался — сайт работает как прежде, просто без сети не откроется.
    });
  }, []);
  return null;
}
