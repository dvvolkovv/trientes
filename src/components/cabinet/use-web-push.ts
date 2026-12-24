"use client";

import { useEffect, useState } from "react";

/**
 * Подписка на веб-пуш этого браузера. Одна дверь на проект: её зовут настройки
 * каналов в профиле и шаг «Разрешения» мастера карточки (слайс IL). Вторая
 * копия подписки разошлась бы с первой (правило BI).
 *
 * Разрешение браузер спрашивает **только после нажатия** — `toggle(true)` зовут
 * из обработчика клика, а не из эффекта.
 */
export type WebPushState =
  | "loading"
  | "unsupported"   // no service worker / push API
  | "denied"        // permission already denied at browser level
  | "off"           // supported, not subscribed in this browser
  | "on";           // supported + subscribed in this browser

// Web Push public key is exposed to the client at build time.
const VAPID_PUBLIC = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const buf = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) buf[i] = raw.charCodeAt(i);
  return buf;
}


export function useWebPush() {
  const [state, setState] = useState<WebPushState>("loading");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (typeof window === "undefined") return;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !VAPID_PUBLIC) {
        if (!cancelled) setState("unsupported");
        return;
      }
      if (Notification.permission === "denied") {
        if (!cancelled) setState("denied");
        return;
      }
      try {
        const reg = await navigator.serviceWorker.getRegistration("/sw.js")
          ?? (await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
        const sub = await reg.pushManager.getSubscription();
        if (!cancelled) setState(sub ? "on" : "off");
      } catch {
        if (!cancelled) setState("unsupported");
      }
    })();
    return () => { cancelled = true; };
  }, []);

  /** true — состояние изменилось. Сбой молча возвращает прежнее состояние. */
  async function toggle(on: boolean): Promise<boolean> {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      if (on) {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") {
          setState(perm === "denied" ? "denied" : "off");
          return false;
        }
        // PushManager wants BufferSource; modern lib types reject the wider
        // Uint8Array<ArrayBufferLike>, so hand it the underlying ArrayBuffer.
        const keyBuf = urlBase64ToUint8Array(VAPID_PUBLIC).buffer as ArrayBuffer;
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBuf });
        const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
        await fetch("/api/push/subscribe", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ endpoint: json.endpoint, keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth } }),
        });
        setState("on");
      } else {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await fetch("/api/push/unsubscribe", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ endpoint: sub.endpoint }),
          });
          await sub.unsubscribe();
        }
        setState("off");
      }
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { state, busy, toggle };
}
