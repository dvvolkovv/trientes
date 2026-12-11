"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

/**
 * Точка на карте в разговоре (слайс FP; ТЗ: «геолокация — например, точка, куда
 * ехать»).
 *
 * Карту в каждом сообщении не рисуем: MapLibre весит больше, чем разговор того
 * стоит. Числа видно глазом, а кнопка открывает навигатор на самой точке — тот же
 * адрес, которым уже пользуются место материала (CD) и ссылка на полку (BC).
 */
export function ChatGeo({
  locale,
  geo,
}: {
  locale: string;
  geo: { lat: number; lon: number; label: string | null };
}) {
  const t = useTranslations("proChats");
  const at = `${geo.lat.toFixed(5)},${geo.lon.toFixed(5)}`;
  return (
    <div className="rounded-[12px] border border-hairline bg-bg-tint px-3 py-2">
      <p className="text-[11px] uppercase tracking-wider text-muted">{t("geoTitle")}</p>
      {geo.label && <p className="text-[13px] font-semibold">{geo.label}</p>}
      <p className="num text-[12.5px] text-muted">{at}</p>
      <Link
        href={`/${locale}/crypto-map?at=${at}`}
        className="mt-1 inline-flex min-h-12 items-center text-[13px] font-semibold text-accent underline"
      >
        {t("geoOpen")}
      </Link>
    </div>
  );
}
