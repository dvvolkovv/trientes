import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { CARD_ACTION } from "@/lib/company-card-ui";

/**
 * Служебное о паспорте (слайс FV).
 *
 * Всё, что относится к **паспорту**, а не к вещи, сворачивается в одну строку внизу
 * карточки: уровень полноты (DG), кто ведёт карточку, готовность к токенизации, заявка
 * производителя (BB), права на медиа (EK), жалоба на паспорт и история правок (DS).
 *
 * Почему сворачиваем, а не убираем совсем: заявка производителя и жалоба правообладателя
 * — живые двери, и это единственный способ найти их снаружи. Убери их — и чужой
 * производитель не сможет заявить права, не написав нам письмом.
 *
 * Почему сворачиваем вообще: покупателю занятия по йоге «L1 · Базовый», «ни один
 * производитель не подтвердил этот паспорт» и «пока не готов к токенизации» не говорят
 * ничего, а на экране они стояли выше цены.
 *
 * `<details>` нативный: раскрытие работает и без JavaScript, второго набора правил вида
 * под это не заводим.
 */
export async function ServiceBlock({
  locale,
  slug,
  level,
  levelName,
  owner,
  manufacturerName,
  gtin,
  canClaim,
  mediaUrl,
  codes,
  children,
}: {
  locale: string;
  slug: string;
  level: number;
  levelName: string;
  owner: { id: string; name: string } | null;
  manufacturerName: string | null;
  /** Штрихкод показываем здесь у тех типов, где он не часть опознания вещи. */
  gtin: string | null;
  canClaim: boolean;
  /** Первый кадр: по нему правообладатель заявляет права (EK). */
  mediaUrl: string | null;
  /**
   * Коды позиции (слайс JV): номер Trientes, свой код класса и международные — GS1 GPC и
   * UNSPSC, ближайшие вверх по дереву (JU). Это язык для машин, поэтому место им здесь.
   */
  codes: { trientesId: string; tcc: string | null; gpc: string | null; unspsc: string | null };
  /** Жалоба на паспорт и история правок — они клиентские и серверные соответственно. */
  children?: React.ReactNode;
}) {
  const t = await getTranslations("products");
  return (
    <div>
        <ul className="flex flex-col gap-1 text-[13px] text-muted">
          <li className="num">{t("service.slug", { slug })}</li>
          {gtin ? (
            <li className="num">
              {t("gtin")}: {gtin}
            </li>
          ) : null}
          <li className="num">{t("service.trientesId", { id: codes.trientesId })}</li>
          {codes.tcc ? <li className="num">{t("service.tcc", { code: codes.tcc })}</li> : null}
          {codes.gpc ? <li className="num">{t("service.gpc", { code: codes.gpc })}</li> : null}
          {codes.unspsc ? <li className="num">{t("service.unspsc", { code: codes.unspsc })}</li> : null}
          <li>{t("service.level", { level: `L${level}`, name: levelName })}</li>
          <li>
            {owner ? (
              <Link
                href={`/${locale}/companies/${owner.id}`}
                className="text-accent"
              >
                {t("byManufacturer", { name: owner.name })}
              </Link>
            ) : manufacturerName ? (
              t("manufacturerStated", { name: manufacturerName })
            ) : (
              t("noManufacturer")
            )}
          </li>
        </ul>

        <div className="mt-4 grid grid-cols-2 gap-2">
          {canClaim ? (
            <Link
              href={`/${locale}/product/${slug}/claim`}
              className={CARD_ACTION}
            >
              {t("claimButton")}
            </Link>
          ) : null}
          {mediaUrl ? (
            <Link
              href={`/${locale}/media-claim?a=${encodeURIComponent(mediaUrl)}`}
              className={CARD_ACTION}
            >
              {t("screen.rightsClaim")}
            </Link>
          ) : null}
        </div>

        {children}
    </div>
  );
}
