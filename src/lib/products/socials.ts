/**
 * Ссылки бренда в паспорте (ТЗ WPP 23.2, слайс ET).
 *
 * **Тип сети не спрашиваем, а выводим из домена.** ТЗ пишет «поле «тип + ссылка», иконки
 * подставляются автоматически» — автоматически и значит, что типу неоткуда взяться,
 * кроме самого адреса: два поля на одну вещь дали бы продавцу объявить ссылку на
 * Instagram «телеграмом» (правило BI «у факта один автор»). Незнакомый домен не отказ:
 * список сетей в ТЗ прямо назван нефиксированным, и такая ссылка показывается своим
 * хостом.
 *
 * Метки — имена собственные и **не переводятся** (решение AU, как знаки сертификации EP).
 * Логотипов брендов не рисуем: чужие товарные знаки, а самодельный глиф хуже отсутствия
 * (разбор CV) — на карточке стоит имя сети словами и общий знак внешней ссылки.
 */
import { safeHttpUrl } from "@/lib/safe-url";

export type ProductSocial = { network: string; url: string };

/** Сколько ссылок бренда принимаем. Сторож, а не норма: больше восьми — это уже не бренд. */
export const MAX_SOCIALS = 8;
const MAX_URL = 500;

/**
 * Реестр сетей: ключ → домены → метка. Домены без `www.` и без поддоменов — сверка идёт
 * по окончанию имени хоста, поэтому `m.facebook.com` и `www.youtube.com` опознаются сами.
 */
export const SOCIAL_NETWORKS: { key: string; label: string; domains: readonly string[] }[] = [
  { key: "x", label: "X", domains: ["x.com", "twitter.com"] },
  { key: "instagram", label: "Instagram", domains: ["instagram.com"] },
  { key: "facebook", label: "Facebook", domains: ["facebook.com", "fb.com", "fb.me"] },
  { key: "telegram", label: "Telegram", domains: ["t.me", "telegram.me", "telegram.org"] },
  { key: "whatsapp", label: "WhatsApp", domains: ["wa.me", "whatsapp.com"] },
  { key: "youtube", label: "YouTube", domains: ["youtube.com", "youtu.be"] },
  { key: "tiktok", label: "TikTok", domains: ["tiktok.com"] },
  { key: "linkedin", label: "LinkedIn", domains: ["linkedin.com"] },
  { key: "pinterest", label: "Pinterest", domains: ["pinterest.com", "pin.it"] },
  { key: "vk", label: "VK", domains: ["vk.com", "vk.ru"] },
  { key: "reddit", label: "Reddit", domains: ["reddit.com"] },
  { key: "github", label: "GitHub", domains: ["github.com"] },
  { key: "threads", label: "Threads", domains: ["threads.net", "threads.com"] },
  { key: "discord", label: "Discord", domains: ["discord.gg", "discord.com"] },
  { key: "mastodon", label: "Mastodon", domains: ["mastodon.social"] },
  { key: "medium", label: "Medium", domains: ["medium.com"] },
];

/** Хост адреса без `www.`; `null` — адрес не разбирается как http(s). */
export function socialHost(url: string): string | null {
  if (!safeHttpUrl(url)) return null;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.startsWith("www.") ? host.slice(4) : host;
  } catch {
    return null;
  }
}

/**
 * Сеть по адресу. Сверяем **окончание** имени хоста с точкой впереди, а не `includes`:
 * `includes` опознал бы `t.me.evil.example` как Telegram.
 */
export function networkOf(url: string): string {
  const host = socialHost(url);
  if (!host) return "other";
  for (const net of SOCIAL_NETWORKS) {
    for (const d of net.domains) {
      if (host === d || host.endsWith(`.${d}`)) return net.key;
    }
  }
  return "other";
}

/** Метка для экрана: имя сети из реестра, а у незнакомого домена — сам хост. */
export function socialLabel(row: ProductSocial): string {
  const known = SOCIAL_NETWORKS.find((n) => n.key === row.network);
  if (known) return known.label;
  return socialHost(row.url) ?? row.url;
}

export type SocialsReason = "socials_invalid" | "too_many_socials" | "socials_duplicate";

/**
 * Разбор списка ссылок. Адрес проверяется **парсером адресов** (правило CP): регулярка
 * «начинается на https://instagram.com» читает `https://instagram.com@evil.example/` как
 * Instagram, а `URL` — как логин на чужом хосте.
 *
 * Повтор **сети** законен (два аккаунта в одной сети бывают), повтор **адреса** — нет:
 * одна и та же ссылка дважды это опечатка, а не второй канал.
 */
export function parseProductSocials(
  raw: unknown,
): { ok: true; value: ProductSocial[] } | { ok: false; reason: SocialsReason } {
  const list = Array.isArray(raw) ? raw : [];
  const out: ProductSocial[] = [];
  const seen = new Set<string>();
  for (const row of list) {
    const r = (row ?? {}) as Record<string, unknown>;
    const url = typeof r.url === "string" ? r.url.trim() : typeof row === "string" ? row.trim() : "";
    // Пустая строка — это пустая строка формы, а не ложь: такую строку просто пропускаем.
    if (!url) continue;
    if (!safeHttpUrl(url) || url.length > MAX_URL) return { ok: false, reason: "socials_invalid" };
    if (seen.has(url)) return { ok: false, reason: "socials_duplicate" };
    seen.add(url);
    out.push({ network: networkOf(url), url });
  }
  if (out.length > MAX_SOCIALS) return { ok: false, reason: "too_many_socials" };
  return { ok: true, value: out };
}

/** Чтение того, что лежит в JSONB: негодная строка не роняет страницу, а исчезает. */
export function asProductSocials(raw: unknown): ProductSocial[] {
  const parsed = parseProductSocials(raw);
  if (parsed.ok) return parsed.value;
  const list = Array.isArray(raw) ? raw : [];
  const out: ProductSocial[] = [];
  for (const row of list) {
    const r = (row ?? {}) as Record<string, unknown>;
    const url = typeof r.url === "string" ? r.url : "";
    if (safeHttpUrl(url)) out.push({ network: networkOf(url), url });
  }
  return out.slice(0, MAX_SOCIALS);
}
