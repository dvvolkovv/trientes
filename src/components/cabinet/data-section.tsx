import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { currentFreshLoginAt } from "@/lib/session-fresh";
import { loginFresh } from "@/lib/pay-link/rules";
import { deletionBlockers, readDeletionFacts } from "@/lib/account/deletion";
import { DeleteAccountButton, DownloadMyDataButton } from "@/components/cabinet/data-controls";

/**
 * «Ваши данные» (слайс FG, ТЗ 13А.4): выгрузка и удаление учётной записи.
 *
 * Два разных права на одном экране, и они стоят в порядке силы: сперва скачать, потом
 * удалить. Перед удалением — два перечня, что уйдёт и что останется (приём окна
 * публикации DH): часть записей платформа обязана сохранить, и узнать об этом человек
 * должен **до** нажатия, а не после.
 */
export async function DataSection({ locale, userId }: { locale: string; userId: string }) {
  const t = await getTranslations("cabinet.data");
  const blockers = deletionBlockers(await readDeletionFacts(userId));
  const fresh = loginFresh(await currentFreshLoginAt(), new Date());

  return (
    <section id="data" className="scroll-mt-24 flex flex-col gap-4">
      <h2 className="text-[20px] font-bold tracking-[-0.02em] md:text-[24px]">{t("title")}</h2>

      {/* Выгрузка */}
      <div className="rounded-[20px] border border-hairline bg-card p-6 md:p-8">
        <h3 className="mb-2 font-semibold">{t("downloadTitle")}</h3>
        <p className="mb-4 text-[13px] text-muted">{t("downloadHint")}</p>
        <DownloadMyDataButton />
      </div>

      {/* Удаление */}
      <div className="rounded-[20px] border border-hairline bg-card p-6 md:p-8">
        <h3 className="mb-2 font-semibold">{t("deleteTitle")}</h3>
        <p className="mb-4 text-[13px] text-muted">{t("deleteHint")}</p>

        <div className="mb-4 grid gap-4 md:grid-cols-2">
          <div className="rounded-[14px] border border-hairline bg-card-alt p-4">
            <p className="mb-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">
              {t("goesTitle")}
            </p>
            <p className="text-[13px] leading-relaxed">{t("goesList")}</p>
          </div>
          <div className="rounded-[14px] border border-hairline bg-card-alt p-4">
            <p className="mb-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">
              {t("staysTitle")}
            </p>
            <p className="text-[13px] leading-relaxed">{t("staysList")}</p>
          </div>
        </div>

        {blockers.length > 0 ? (
          <div className="mb-4 flex flex-col gap-2 rounded-[14px] border border-amber-500/40 bg-amber-500/5 p-4">
            <p className="text-[13px] font-semibold">{t("blockedTitle")}</p>
            <ul className="flex flex-col gap-1 text-[13px] text-muted">
              {blockers.map((b) => (
                <li key={b.code}>
                  {b.code === "owns_company" ? (
                    <>
                      {t("blockers.owns_company")}{" "}
                      {b.companies.map((c, i) => (
                        <span key={c.id}>
                          {i > 0 ? ", " : ""}
                          <Link
                            className="underline decoration-dotted"
                            href={`/${locale}/cabinet/companies/${c.id}`}
                          >
                            {c.name}
                          </Link>
                        </span>
                      ))}
                    </>
                  ) : b.code === "live_service_order" ? (
                    t("blockers.live_service_order", { count: b.count })
                  ) : (
                    t("blockers.platform_staff")
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <DeleteAccountButton locale={locale} blocked={blockers.length > 0} staleLogin={!fresh} />
      </div>
    </section>
  );
}
