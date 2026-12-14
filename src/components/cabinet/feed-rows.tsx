"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { SOURCE_ICON, sourceLabelKey, type NotifySource } from "@/lib/notifications/sources";

export type FeedRowView = {
  id: string;
  source: NotifySource;
  companyName: string | null;
  title: string;
  body: string | null;
  url: string | null;
  channels: string[];
  heldReason: string | null;
  createdAt: string;
  readAt: Date | string | null;
};

/**
 * Строки общего потока. Клиентский компонент только ради времени: его формат
 * принадлежит языку страницы, а не браузеру (болезнь DD).
 */
export function FeedRows({ locale, rows }: { locale: string; rows: FeedRowView[] }) {
  const t = useTranslations("notifications");
  const format = useFormatter();

  if (rows.length === 0) {
    return (
      <div className="rounded-[18px] border border-hairline bg-card p-5 text-[13px] text-muted">
        {t("empty")}
      </div>
    );
  }

  return (
    <ul className="space-y-3">
      {rows.map((row) => {
        const body = (
          <div className="min-w-0">
            <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] uppercase tracking-[0.14em] text-muted">
              <span>
                {SOURCE_ICON[row.source]} {t(`source.${row.source}`)}
              </span>
              {row.companyName ? <span className="truncate">· {row.companyName}</span> : null}
              <span className="num">
                · {format.dateTime(new Date(row.createdAt), { dateStyle: "medium", timeStyle: "short" })}
              </span>
            </div>
            <div className="text-[15px] font-semibold [overflow-wrap:anywhere]">{row.title}</div>
            {row.body ? (
              <p className="mt-1 whitespace-pre-wrap text-[13px] text-muted [overflow-wrap:anywhere]">
                {row.body}
              </p>
            ) : null}
            {/* Молчание каналов названо словами: погасшее без объяснения читается
                как потеря (правило BG). */}
            {row.heldReason ? (
              <p className="mt-2 text-[12px] text-yellow-500">{t(`held.${row.heldReason}`)}</p>
            ) : null}
          </div>
        );
        return (
          <li
            key={row.id}
            className={`rounded-[18px] border bg-card p-4 ${
              row.readAt ? "border-hairline" : "border-accent/60"
            }`}
          >
            {row.url ? (
              <Link href={localUrl(row.url, locale)} className="block">
                {body}
              </Link>
            ) : (
              body
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Ссылка уведомления собрана с полным адресом сайта (её же читает письмо). На
 * своей странице переходим внутренним путём, чужой адрес оставляем как есть.
 */
function localUrl(url: string, locale: string): string {
  try {
    const parsed = new URL(url, "https://trientes.org");
    if (parsed.hostname.endsWith("trientes.org")) return parsed.pathname + parsed.search + parsed.hash;
    return url;
  } catch {
    return `/${locale}/cabinet`;
  }
}
