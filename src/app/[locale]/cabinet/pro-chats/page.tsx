import Link from "next/link";
import { setRequestLocale, getTranslations, getFormatter } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { listProThreads } from "@/lib/specialists/threads";

export const dynamic = "force-dynamic";

/**
 * Разговоры по услугам (слайс DB) — одна страница на обе стороны.
 *
 * Кто я в нитке, считается из самой нитки, а не выбирается в адресе: две
 * страницы — «мои специалисты» и «мои заказчики» — это две копии одного списка,
 * которые разошлись бы по виду (прецедент одной сборки витрины в BX).
 */
export default async function ProChatsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/pro-chats");
  const t = await getTranslations();
  const format = await getFormatter();
  const rows = await listProThreads(user.id);

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={t("cabinet.kicker")}
      title={t("proChats.title")}
      backLabel={t("cabinet.hub.back")}
    >
      {rows.length === 0 ? (
        <p className="text-[13px] text-muted">{t("proChats.none")}</p>
      ) : (
        // `grid-cols-1` — это `minmax(0, 1fr)`: у голого `grid` ячейка получает ширину
        // по содержимому и ниже `min-content` не сжимается, поэтому длинное имя
        // растягивало список за край окна (поймано измерением на 280 px).
        <div className="grid grid-cols-1 gap-2">
          {rows.map((row) => (
            <Link
              key={row.id}
              href={`/${locale}/cabinet/pro-chats/${row.id}`}
              className="flex min-h-[72px] items-center gap-3 rounded-[18px] border border-hairline bg-card px-4 py-3 transition-colors hover:border-accent/60"
            >
              <span className="h-10 w-10 shrink-0 overflow-hidden rounded-full border border-hairline bg-card-alt">
                {row.otherAvatar ? (
                  // Снимок бывает с чужого хоста (Google, GitHub) — обычный <img>.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={row.otherAvatar} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span className="flex h-full w-full items-center justify-center text-[15px] font-bold text-muted">
                    {(row.otherName || row.otherUsername).trim().slice(0, 1).toUpperCase()}
                  </span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                {/* `min-w-0` обязателен и вложенному ряду: без него `truncate` внутри
                    не работает вовсе, и длинное имя растягивает строку за край окна
                    (поймано измерением на 280 px, дефект живёт с DB). */}
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-[14px] font-semibold">{row.otherName || row.otherUsername}</span>
                  {row.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-accent" aria-hidden />}
                </span>
                <span className="block truncate text-[12.5px] text-muted">
                  {row.previewEvent
                    ? t(`serviceOrder.event.${row.previewEvent}`)
                    : row.preview ||
                      // Вложение или точка вместо текста (слайс FP): слова подставляет
                      // страница на своём языке, пустая строка читалась бы как сбой.
                      (row.previewMedia
                        ? t(`proChats.mediaPreview.${row.previewMedia}`)
                        : t("proChats.noPreview"))}
                </span>
                <span className="num block text-[11px] text-muted">
                  {t(`proChats.role.${row.side}`)} ·{" "}
                  {format.dateTime(row.lastMessageAt, { dateStyle: "short", timeStyle: "short" })}
                  {row.blocked ? ` · ${t("proChats.blockedMark")}` : ""}
                </span>
              </span>
            </Link>
          ))}
        </div>
      )}
      <p className="mt-4 text-[12px] text-muted">{t("proChats.hint")}</p>
    </CabinetSectionShell>
  );
}
