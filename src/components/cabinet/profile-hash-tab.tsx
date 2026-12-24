"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { PROFILE_SECTION_TAB, type ProfileTab } from "@/lib/cabinet/profile-tabs";

/**
 * Старые ссылки вида `/cabinet/profile#settings` (письма, закладки) сервер не
 * видит: якорь в запрос не попадает. Браузер его видит — и уводит в ту вкладку,
 * где этот раздел теперь живёт.
 */
export function ProfileHashTab({ current }: { current: ProfileTab }) {
  const router = useRouter();
  useEffect(() => {
    const section = window.location.hash.slice(1);
    const tab = PROFILE_SECTION_TAB[section];
    if (!tab || tab === current) return;
    const q = new URLSearchParams(window.location.search);
    if (tab === "card") q.delete("tab");
    else q.set("tab", tab);
    const s = q.toString();
    router.replace(`${window.location.pathname}${s ? `?${s}` : ""}#${section}`);
  }, [current, router]);
  return null;
}
