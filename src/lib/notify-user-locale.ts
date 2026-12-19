import { prisma } from "@/lib/prisma";
import { pickLocale } from "@/lib/locales";
import { rawMessage } from "@/lib/messages-raw";
import { notifyUser } from "@/lib/notify";
import type { NotifySource } from "@/lib/notifications/sources";

const SITE_ORIGIN = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

/**
 * Весть человеку на языке **его** кабинета — одна дверь на проект.
 *
 * Правило живёт с слайса AO («заготовки — на языке кабинета заявителя: текст
 * прочитает он»), и ему же следуют письмо сброса пароля, вопрос владельцу точки
 * в AQ и числа в записи получателя в GI. Держалось оно, однако, только памятью:
 * живой обход 19 декабря нашёл в ленте русского кабинета двадцать четыре
 * английские строки — «✅ Your point "ALTA" was approved…» и подобные, то есть
 * все решения модератора приходили заявителю по-английски.
 *
 * Строки читаются `rawMessage`, а не `getTranslations`: тот ходит через
 * `requestLocale` и вне запроса падает, а зовут эту дверь и серверные экшены, и
 * прогоны воркера (та же причина, что у `notifyApplicantOfMessage`).
 *
 * Адрес собирается **с локалью получателя**: прежде в теле вести стоял жёсткий
 * `/en/`, и человек из русского кабинета попадал по ссылке на английскую
 * страницу.
 *
 * Сотрудникам платформы эта дверь не нужна: их служебные тексты по решению AS
 * остаются английскими. Граница — `tests/notify-locale.test.ts`.
 */
export async function notifyInUserLocale(input: {
  userId: string;
  source: NotifySource;
  /** Ключ темы в `notify.decision.*`: рядом лежат `subject` и `text`. */
  key: string;
  vars?: Record<string, string | number>;
  /** Путь без отрезка локали («/companies/xxx»): локаль подставит получатель. */
  path?: string;
  companyId?: string | null;
}): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { preferredLocale: true },
  });
  const locale = pickLocale(user?.preferredLocale);
  const vars = input.vars ?? {};
  const url = input.path ? `${SITE_ORIGIN}/${locale}${input.path}` : undefined;
  const subject = await rawMessage(locale, `${input.key}.subject`, vars);
  const body = await rawMessage(locale, `${input.key}.text`, vars);
  await notifyUser({
    source: input.source,
    userId: input.userId,
    subject,
    text: url ? `${body}\n${url}` : body,
    url,
    companyId: input.companyId ?? undefined,
  });
}
