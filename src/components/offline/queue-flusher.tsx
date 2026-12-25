"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { acceptClassCash, markClassAttendance } from "@/app/actions/classes";
import { OFFLINE_QUEUE_EVENT, readQueue, removeFromQueue, type OfflineItem } from "@/lib/offline/queue";

/**
 * Отправляет отложенные без сети отметки, как только сеть вернулась (слайс IW), и
 * показывает их число полоской: отметка, о которой человек не знает, что она ещё не ушла,
 * — та же неправда, что погасшая без объяснения кнопка (правило BG).
 */
export function OfflineQueueFlusher() {
  const t = useTranslations("offline");
  const router = useRouter();
  const [count, setCount] = useState(0);

  useEffect(() => {
    let running = false;
    const refresh = () => setCount(readQueue(window.localStorage).length);
    async function flush() {
      if (running || !navigator.onLine) return;
      const items = readQueue(window.localStorage);
      if (items.length === 0) return;
      running = true;
      let sent = 0;
      for (const item of items) {
        try {
          await send(item);
          // Сервер ответил — удачно или отказом: повтор отказа не исправит.
          removeFromQueue(window.localStorage, item.id);
          sent += 1;
        } catch {
          break; // сеть снова пропала — продолжим при следующем «online»
        }
      }
      running = false;
      refresh();
      if (sent > 0) router.refresh();
    }
    refresh();
    void flush();
    const onChange = () => {
      refresh();
      void flush();
    };
    window.addEventListener("online", onChange);
    window.addEventListener(OFFLINE_QUEUE_EVENT, refresh);
    return () => {
      window.removeEventListener("online", onChange);
      window.removeEventListener(OFFLINE_QUEUE_EVENT, refresh);
    };
  }, [router]);

  if (count === 0) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-0 z-40 mx-auto w-fit max-w-[92vw] rounded-full border border-hairline bg-card px-4 py-2 text-[12.5px] shadow"
      style={{ bottom: "calc(var(--tabbar-h, 0px) + 12px)" }}
    >
      {t("pending", { count })}
    </div>
  );
}

async function send(item: OfflineItem): Promise<void> {
  if (item.kind === "attendance") await markClassAttendance({ bookingId: item.bookingId, status: item.status });
  else await acceptClassCash({ bookingId: item.bookingId });
}
