import { getRequestConfig } from "next-intl/server";
import { notFound } from "next/navigation";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/locales";

/**
 * Слитый словарь на локаль — считается один раз за жизнь процесса.
 *
 * Слияние обходит десять тысяч ключей и стоит ~18 мс (живой замер 19.12.2026), а
 * файлы переводов статичны: они попадают в сборку и между запросами не меняются.
 * Пересчитывать его на каждый запрос — плата ни за что, тем более что словарь
 * спрашивают дважды: раскладка (срез страницы) и сборщик клиентского файла.
 */
const MERGED = new Map<string, Tree>();

async function messagesFor(locale: Locale): Promise<Tree> {
  const ready = MERGED.get(locale);
  if (ready) return ready;
  // English is merged in as a base so a key missing from a translation falls
  // back to readable English instead of rendering its raw dotted path to the
  // user. Deep merge: a locale may translate part of a namespace.
  const base = (await import("../messages/en.json")).default as unknown as Tree;
  const messages =
    locale === "en"
      ? base
      : deepMerge(base, (await import(`../messages/${locale}.json`)).default as unknown as Tree);
  MERGED.set(locale, messages);
  return messages;
}

export default getRequestConfig(async ({ requestLocale }) => {
  const locale = (await requestLocale) as Locale | undefined;
  if (!locale || !SUPPORTED_LOCALES.includes(locale)) notFound();
  return { locale, messages: await messagesFor(locale) };
});

type Node = string | string[] | Tree;
type Tree = { [k: string]: Node };

/** Arrays (e.g. home.ticker.phrases) are replaced wholesale, never merged. */
function deepMerge(base: Tree, over: Tree): Tree {
  const out: Tree = { ...base };
  for (const [k, v] of Object.entries(over)) {
    const b = out[k];
    const mergeable =
      v && typeof v === "object" && !Array.isArray(v) &&
      b && typeof b === "object" && !Array.isArray(b);
    out[k] = mergeable ? deepMerge(b as Tree, v as Tree) : v;
  }
  return out;
}
