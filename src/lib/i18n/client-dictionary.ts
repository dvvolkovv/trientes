import { createHash } from "node:crypto";
import { getMessages } from "next-intl/server";
import { clientRoots } from "./client-messages";
import type { Locale } from "@/lib/locales";

/**
 * Полный словарь браузера для локали — тот, что догружается после первой
 * отрисовки (`src/components/i18n/messages-provider.tsx`).
 *
 * Это **не весь** словарь: серверные области (23 корня из 102 — `home`,
 * `markets`, `notify`, `login`…) на клиенте не читает никто, и возить их
 * незачем.
 *
 * Версия — короткий отпечаток самого содержимого, а не номер сборки: она
 * стоит в адресе, поэтому ответ можно отдавать с вечным кэшем, а изменившийся
 * перевод сменит адрес сам.
 */

type Dictionary = { version: string; messages: Record<string, unknown> };

const CACHE = new Map<string, Dictionary>();

export async function clientDictionary(locale: Locale): Promise<Dictionary> {
  const ready = CACHE.get(locale);
  if (ready) return ready;
  const all = (await getMessages({ locale })) as Record<string, unknown>;
  const messages: Record<string, unknown> = {};
  for (const root of clientRoots()) {
    if (root in all) messages[root] = all[root];
  }
  const version = createHash("sha1").update(JSON.stringify(messages)).digest("hex").slice(0, 12);
  const value = { version, messages };
  CACHE.set(locale, value);
  return value;
}

/** Адрес словаря для браузера: версия в запросе, поэтому кэш вечный. */
export async function clientDictionaryUrl(locale: Locale): Promise<string> {
  const { version } = await clientDictionary(locale);
  return `/api/messages/${locale}?v=${version}`;
}
