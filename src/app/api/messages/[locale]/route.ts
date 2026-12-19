import { NextResponse } from "next/server";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/locales";
import { clientDictionary } from "@/lib/i18n/client-dictionary";

/**
 * Словарь браузера одним файлом.
 *
 * Первая загрузка страницы несёт только срез её маршрута (слайс GO), а этот
 * адрес добирает остальное сразу после отрисовки — чтобы переход **внутри
 * сайта** не оставлял путей ключей на экране: раскладка при клиентской
 * навигации не перерисовывается, и её словарь застывает на первой открытой
 * странице (разбор в `src/lib/i18n/client-messages.ts`).
 *
 * Версия содержимого стоит в адресе, поэтому ответ кэшируется навсегда: на
 * весь сеанс это один запрос, а изменившийся перевод сменит адрес сам.
 */
export const dynamic = "force-static";
export const revalidate = false;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ locale: string }> },
) {
  const { locale } = await params;
  if (!(SUPPORTED_LOCALES as readonly string[]).includes(locale)) {
    return NextResponse.json({ error: "unknown_locale" }, { status: 404 });
  }
  const { messages } = await clientDictionary(locale as Locale);
  return NextResponse.json(messages, {
    headers: { "cache-control": "public, max-age=31536000, immutable" },
  });
}

export function generateStaticParams() {
  return SUPPORTED_LOCALES.map((locale) => ({ locale }));
}
