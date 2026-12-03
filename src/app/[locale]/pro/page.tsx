import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { DIRECTORY_LIMIT, parseSkillFilter, readDirectory } from "@/lib/specialists/directory";
import { SPECIALIST_SKILLS } from "@/lib/specialists/skills";
import { ADMIN_COLUMN, ADMIN_FILTER_GRID, ADMIN_FILTER_TILE } from "@/lib/admin-ui";
import { CARD_ACTION, CARD_ACTION_PRIMARY, CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { CardIcon } from "@/components/company-card/icons";
import { DutyPill } from "@/components/specialist/duty-pill";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "proDirectory" });
  return {
    title: t("metaTitle"),
    description: t("subtitle"),
    // Поиску страницу пока не отдаём — по той же причине, что и карточку (DB):
    // отзывов и закрытых заказов ещё нет, а открытая регистрация со свободным
    // текстом в выдаче это приглашение спаму. Снять запрет — одна строка в день,
    // когда у карточек появятся работы.
    robots: { index: false, follow: true },
  };
}

/**
 * Каталог специалистов (слайс DC) — то, чего не хватало владельцу: дверь
 * «найти мастера», а не только «стать мастером».
 *
 * Отбор один — профессия, и он в адресе (`?skill=`), а не в состоянии браузера:
 * страница остаётся серверной, ссылку на «сантехников» можно переслать, и та же
 * строка адреса ведёт на карту тем же отбором.
 *
 * Географии в списке нет намеренно: зона выезда — место, а не строка
 * (`zoneLabel` человек пишет сам), и отбирать по нему городом значило бы
 * угадывать. Поэтому «где» живёт на карте, и это сказано на экране.
 */
export default async function SpecialistDirectoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ skill?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();
  const skill = parseSkillFilter((await searchParams).skill);
  const page = await readDirectory({ skill });

  const mapHref = `/${locale}/crypto-map${skill ? `?skill=${skill}` : ""}`;
  const chips = SPECIALIST_SKILLS.filter((s) => (page.counts[s] ?? 0) > 0);

  return (
    <main className={`${ADMIN_COLUMN} space-y-4 py-8 md:py-12`}>
      <section className={CARD_PANEL}>
        <h1 className="text-[22px] font-bold tracking-[-0.02em] sm:text-[26px]">{t("proDirectory.title")}</h1>
        <p className="mt-1 text-[13.5px] text-muted-strong">{t("proDirectory.subtitle")}</p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <Link href={mapHref} className={CARD_ACTION_PRIMARY}>
            <CardIcon name="pin" />
            {t("proDirectory.openMap")}
          </Link>
          <Link href={`/${locale}/cabinet/specialist`} className={CARD_ACTION}>
            <CardIcon name="user" />
            {t("proDirectory.becomePro")}
          </Link>
        </div>
      </section>

      {/* Профессии плитками, а не лентой пилюль: палец, а не слово (правило AN).
          Профессия без единого специалиста плитки не получает — она вела бы в
          пустой список и обещала бы выбор, которого нет. */}
      {chips.length > 0 && (
        <section className={CARD_PANEL}>
          <div className={CARD_HEADING}>{t("proDirectory.skillsHeading")}</div>
          <div className={ADMIN_FILTER_GRID}>
            <Link
              href={`/${locale}/pro`}
              className={`${ADMIN_FILTER_TILE} ${skill ? "border-hairline" : "border-accent bg-accent/10"}`}
            >
              <span className="text-[13px] font-semibold leading-tight">{t("proDirectory.all")}</span>
              <span className="num text-[12px] text-muted">{page.totalAll}</span>
            </Link>
            {chips.map((s) => (
              <Link
                key={s}
                href={`/${locale}/pro?skill=${s}`}
                className={`${ADMIN_FILTER_TILE} ${skill === s ? "border-accent bg-accent/10" : "border-hairline"}`}
              >
                <span className="text-[13px] font-semibold leading-tight">{t(`specialist.skill.${s}`)}</span>
                <span className="num text-[12px] text-muted">{page.counts[s]}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {page.rows.length === 0 ? (
        <section className={CARD_PANEL}>
          <p className="text-[14px] font-semibold">
            {skill ? t("proDirectory.emptySkill") : t("proDirectory.emptyAll")}
          </p>
          <p className="mt-1 text-[13px] text-muted">{t("proDirectory.emptyHint")}</p>
          {skill && (
            <Link href={`/${locale}/pro`} className={`${CARD_ACTION} mt-3`}>
              {t("proDirectory.showAll")}
            </Link>
          )}
        </section>
      ) : (
        <section className="space-y-3">
          {page.rows.map((card) => {
            const initials = (card.displayName || card.username).trim().slice(0, 1).toUpperCase();
            return (
              <Link
                key={card.username}
                href={`/${locale}/pro/${card.username}`}
                className={`${CARD_PANEL} block transition-colors hover:border-accent/60`}
              >
                <div className="flex items-start gap-3">
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-full border border-hairline bg-card-alt">
                    {card.avatarUrl ? (
                      // Снимок бывает с чужого хоста (Google, GitHub) — обычный <img>.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={card.avatarUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-[17px] font-bold text-muted">
                        {initials}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="num text-[11px] uppercase tracking-[0.18em] text-muted">
                      {card.skills.map((s) => t(`specialist.skill.${s}`)).join(" · ") ||
                        t("specialist.noSkills")}
                    </div>
                    <div className="mt-0.5 text-[16px] font-bold leading-tight [overflow-wrap:anywhere]">
                      {card.displayName || card.username}
                    </div>
                    {card.headline && (
                      <p className="mt-1 text-[13px] leading-snug text-muted-strong">{card.headline}</p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <DutyPill duty={card.duty} />
                      <span className="text-[12px] text-muted">
                        {card.zoneLabel
                          ? t("specialist.zoneWithLabel", { km: card.radiusKm, place: card.zoneLabel })
                          : t("specialist.zoneRadius", { km: card.radiusKm })}
                      </span>
                    </div>
                    {card.companies.length > 0 && (
                      <div className="mt-1 text-[12px] text-muted">
                        {t("specialist.worksFor", {
                          company: card.companies.map((c) => c.name).join(", "),
                        })}
                      </div>
                    )}
                    {card.priceText && (
                      <div className="mt-1 text-[13px] font-semibold">{card.priceText}</div>
                    )}
                  </div>
                </div>
              </Link>
            );
          })}
          {/* Усечение называется вслух: правило BK — молчаливое обрезание
              читается как «это все». */}
          {page.truncated && (
            <p className="text-[12px] text-muted">
              {t("proDirectory.truncated", { shown: DIRECTORY_LIMIT, total: page.total })}
            </p>
          )}
        </section>
      )}

      {/* Честно о том, как собран список и чего в нём пока нет. */}
      <section className={CARD_PANEL}>
        <div className={CARD_HEADING}>{t("proDirectory.notesHeading")}</div>
        <ul className="space-y-1.5 text-[12.5px] text-muted">
          <li>{t("proDirectory.orderNote")}</li>
          <li>{t("proDirectory.whereNote")}</li>
          <li>{t("proDirectory.orderSoonNote")}</li>
        </ul>
      </section>
    </main>
  );
}
