import { getFormatter, getTranslations } from "next-intl/server";
import { CARD_HEADING, CARD_PANEL } from "@/lib/company-card-ui";
import { readProductHistory } from "@/lib/products/read";
import { fieldLabelKey } from "@/lib/products/field-label";

/**
 * Блок 9 карточки покупателя (ТЗ WPP, раздел 10): «История паспорта — кто создал, кто
 * дополнял, версии».
 *
 * **Предприятиями и датами, без имён людей.** Наружу человек виден `@именем-входа`
 * (решение BT), а правку в паспорт вносит сотрудник от имени предприятия (правило BB):
 * поэтому в публичной истории стоит предприятие, дата и что менялось. В кабинете у той
 * же строки виден автор-человек — там он свой.
 *
 * Своей нумерации версий не заводим, пока хэш версии не пишется в контракт (пункт 10
 * порядка волны 1, блокирован снаружи): версии считаются строками правок, и это
 * измеримый факт, а не придуманный номер.
 *
 * Подписи полей читаются из области кабинета (`cabinetProducts.field.*`): набор тот же,
 * и вторая копия пятнадцати строк разошлась бы с первой (болезнь списка локалей, AU).
 */
export async function PassportStory({ productId }: { productId: string }) {
  const [t, tf, format, rows] = await Promise.all([
    getTranslations("products.story"),
    getTranslations("cabinetProducts"),
    getFormatter(),
    readProductHistory(productId, 12),
  ]);
  if (rows.length === 0) return null;

  const day = (d: Date) => format.dateTime(d, { day: "numeric", month: "short", year: "numeric" });
  const created = rows.find((r) => r.field === "created") ?? rows[rows.length - 1];

  return (
    <section className={`${CARD_PANEL} mt-8`}>
      <p className={CARD_HEADING}>{t("heading")}</p>
      <p className="text-[13px]">
        {created.company
          ? t("createdBy", { company: created.company.displayName, date: day(created.createdAt) })
          : t("created", { date: day(created.createdAt) })}
      </p>
      <ul className="mt-3 flex flex-col gap-1.5">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
            <span className="num text-muted">{day(r.createdAt)}</span>
            <span>
              {r.revertOfId ? `${tf("reverted")} ` : ""}
              {tf(`field.${fieldLabelKey(r.field)}`)}
            </span>
            {r.company ? <span className="text-muted">· {r.company.displayName}</span> : null}
          </li>
        ))}
      </ul>
      <p className="num mt-3 text-[12px] text-muted">{t("edits", { count: rows.length })}</p>
      <p className="mt-1 text-[11px] leading-snug text-muted">{t("note")}</p>
    </section>
  );
}
