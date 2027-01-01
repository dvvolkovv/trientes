import Link from "next/link";
import { setRequestLocale, getTranslations } from "next-intl/server";
import { requireCabinetUser } from "@/lib/cabinet/viewer";
import { CabinetSectionShell } from "@/components/cabinet/section-shell";
import { ADMIN_BUTTON_SECONDARY } from "@/lib/admin-ui";
import { readAdvisorClients } from "@/lib/accounting/clients";
import { intlLocale } from "@/lib/locales";
import { booksCall, booksConfigured } from "@/lib/books/client";

type BooksClient = {
  tenant_id: string;
  last_closed: string | null;
  open_months: string[];
  checklist: { month: string; items: { key: string; count: number }[] } | null;
};

/**
 * Состояние клиентов в Trientes Books (слайс LB) — одним запросом на весь список, а не на
 * строку (дефект AD), и с коротким сроком: страница не ждёт чужую службу дольше трёх
 * секунд. Молчание — `null`, и экран говорит это словами, а не рисует пустоту.
 */
async function readBooksClients(userId: string, locale: string): Promise<Map<string, BooksClient> | null> {
  if (!booksConfigured()) return null;
  try {
    const r = await booksCall("GET", `/v1/advisors/${encodeURIComponent(userId)}/clients?locale=${locale === "ru" ? "ru" : "en"}`, { timeoutMs: 3000 });
    if (r.status !== 200 || !Array.isArray(r.body.clients)) return null;
    return new Map((r.body.clients as BooksClient[]).map((c) => [c.tenant_id, c]));
  } catch {
    return null;
  }
}

export const dynamic = "force-dynamic";

/**
 * Клиентские компании налогового консультанта (слайс HO; ТЗ, таблица ролей: «в его
 * кабинете — список клиентских компаний со сроками отчётности по каждой, и он ведёт их
 * всех из одного места»).
 *
 * Своей связи у консультанта нет: список считается по праву `tax` в чужих предприятиях
 * (разбор спеки, раздел 4). Своих компаний тут нет — они стоят в «Мои компании», и
 * вторая строка о том же была бы повтором (правило CV).
 *
 * Сумм выручки и налога на экране нет намеренно: это запрос на каждую строку списка
 * (дефект производительности AD), а цифры стоят внутри самой компании, куда ведут ссылки.
 */
export default async function CabinetClientsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await requireCabinetUser(locale, "/cabinet/clients");
  const [t, tc] = await Promise.all([getTranslations("advisorClients"), getTranslations()]);

  const rows = await readAdvisorClients(user.id);
  const books = rows.some((r) => r.booksTenantId) ? await readBooksClients(user.id, locale) : null;
  const monthLabel = (month: string) =>
    new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(
      new Date(`${month}-01T00:00:00Z`),
    );

  return (
    <CabinetSectionShell
      locale={locale}
      kicker={tc("cabinet.kicker")}
      title={t("title")}
      backLabel={tc("cabinet.hub.back")}
    >
      <p className="text-sm leading-snug text-muted">{t("intro")}</p>

      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted">{t("empty")}</p>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-3">
          {rows.map((row) => (
            <section key={row.companyId} className="rounded-[14px] border border-hairline bg-card p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="min-w-0 text-[17px] font-semibold tracking-[-0.01em]">{row.name}</h2>
                <span className="num shrink-0 text-[11px] uppercase tracking-[0.18em] text-muted">
                  {row.country ?? "—"}
                </span>
              </div>

              {!row.accountingOn ? (
                <p className="mt-2 text-[12.5px] leading-snug text-muted">{t("accountingOff")}</p>
              ) : (
                <>
                  <p className="mt-2 text-[12.5px] leading-snug text-muted">
                    {row.vatFiling
                      ? t("filing", { filing: t(`vatFiling.${row.vatFiling}` as never) })
                      : t("noProfile")}
                    {row.bookkeeping ? ` · ${t(`bookkeeping.${row.bookkeeping}` as never)}` : ""}
                  </p>
                  {row.filingNote ? (
                    <p className="mt-1 text-[12px] leading-snug text-muted">{row.filingNote}</p>
                  ) : null}
                  <p className="mt-1 text-[12.5px] leading-snug">
                    {row.lastClosed
                      ? t("lastClosed", { month: monthLabel(row.lastClosed) })
                      : t("neverClosed")}
                    {row.openMonths > 0 ? ` · ${t("openMonths", { count: row.openMonths })}` : ""}
                  </p>
                  {!row.accountingCurrency ? (
                    <p className="mt-1 text-[12.5px] leading-snug text-down">{t("noCurrency")}</p>
                  ) : null}
                  {row.needsReview ? (
                    <p className="mt-1 text-[12.5px] leading-snug text-down">{t("needsReview")}</p>
                  ) : null}
                  {!row.canEdit ? (
                    <p className="mt-1 text-[12px] leading-snug text-muted">{t("readonly")}</p>
                  ) : null}
                  {row.booksTenantId ? (() => {
                    const b = books?.get(row.booksTenantId);
                    return (
                      <div className="mt-3 border-s-2 border-hairline ps-3">
                        <p className="text-[11px] uppercase tracking-[0.18em] text-muted">{t("books.title")}</p>
                        {books === null ? (
                          <p className="mt-1 text-[12.5px] leading-snug text-muted">{t("books.silent")}</p>
                        ) : !b ? (
                          <p className="mt-1 text-[12.5px] leading-snug text-muted">{t("books.notEntered")}</p>
                        ) : (
                          <>
                            <p className="mt-1 text-[12.5px] leading-snug">
                              {!b.last_closed && !b.open_months.length ? t("books.nothingYet") : (
                                <>
                                  {b.last_closed ? t("books.lastClosed", { month: monthLabel(b.last_closed) }) : t("books.neverClosed")}
                                  {" · "}
                                  {b.open_months.length ? t("books.openMonths", { count: b.open_months.length }) : t("books.allClosed")}
                                </>
                              )}
                            </p>
                            {b.checklist?.items.length ? (
                              <p className="mt-1 text-[12.5px] leading-snug text-down">
                                {t("books.blocking", {
                                  month: monthLabel(b.checklist.month),
                                  items: b.checklist.items
                                    .map((i) => (t.has(`books.item.${i.key}` as never) ? t(`books.item.${i.key}` as never, { n: i.count } as never) : `${i.key} ${i.count}`))
                                    .join(" · "),
                                })}
                              </p>
                            ) : null}
                          </>
                        )}
                      </div>
                    );
                  })() : null}
                </>
              )}

              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Link
                  href={`/${locale}/cabinet/companies/${row.companyId}/accounting`}
                  className={ADMIN_BUTTON_SECONDARY}
                >
                  {t("openAccounting")}
                </Link>
                <Link
                  href={`/${locale}/cabinet/companies/${row.companyId}/reports`}
                  className={ADMIN_BUTTON_SECONDARY}
                >
                  {t("openReports")}
                </Link>
                {row.booksTenantId && row.accountingOn ? (
                  // Обычная ссылка, а не Link: вход уходит редиректом на другой сервис.
                  <a href={`/api/books/panel/${row.companyId}?lang=${locale}`} className={`${ADMIN_BUTTON_SECONDARY} sm:col-span-2`}>
                    {t("books.open")}
                  </a>
                ) : null}
              </div>
            </section>
          ))}
        </div>
      )}
    </CabinetSectionShell>
  );
}
