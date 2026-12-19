/**
 * Дата документа на языке страницы (слайс HK). ISO в договоре читается как машинная
 * строка — ровно та болезнь, что чинил DD у срока приглашения; стиль берём общий для
 * проекта: `toLocaleDateString(intlLocale(locale))`, второго не заводим (болезнь AU).
 */
import { intlLocale } from "@/lib/locales";

export function contractDay(locale: string, iso: string | null): string {
  if (!iso) return "\u2014";
  return new Date(`${iso}T00:00:00.000Z`).toLocaleDateString(intlLocale(locale), {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
