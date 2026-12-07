"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { CLOUD_FIELD_KEYS, KEPT_FIELD_KEYS } from "@/lib/products/publish";
import { PublishConsent } from "@/components/product/publish-consent";
import { AiCheckPanel, useAiCheck, type StoredAiCheck } from "@/components/product/ai-check";

export type SimilarRow = { id: string; slug: string; name: string; brand: string | null };

/**
 * Окно предупреждения перед публикацией паспорта в облако (ТЗ WPP 9.1): перечень полей,
 * похожие паспорта, чего не хватает, отметка согласия и подпись.
 *
 * Своим компонентом, потому что дверей две — отдельная страница публикации (слайс DH) и
 * последний шаг мастера создания (слайс DK). Вторая копия этих списков разошлась бы с
 * первой, и человек подписывал бы согласие с одним текстом, а читал другой.
 */
export function PublishPanel({
  companyId,
  productId,
  locale,
  slug,
  ready,
  missing,
  similar,
  canSign,
  fillHref,
  aiCheck,
  draftVariants,
  signedInBatch,
  bannedGroup,
}: {
  companyId: string;
  productId: string;
  locale: string;
  slug: string;
  ready: boolean;
  missing: readonly string[];
  similar: readonly SimilarRow[];
  canSign: boolean;
  /** Куда ведёт «дозаполнить»: у страницы это паспорт, у мастера — предыдущий шаг. */
  fillHref?: string;
  /** Записанная ИИ-проверка (слайс DQ): её же переиспользует подпись, если вход не менялся. */
  aiCheck?: StoredAiCheck | null;
  /**
   * Сколько черновых вариантов уйдёт в облако этой же подписью (слайс DT). Молчать об
   * этом нельзя: подписывают то, что прочитали.
   */
  draftVariants?: number;
  /** Согласие подписано пакетом загрузки (слайс DU): второй подписи не просим. */
  signedInBatch?: boolean;
  /** Отмечена запрещённая группа (слайс EH): публикации не будет, и это сказано словами. */
  bannedGroup?: boolean;
}) {
  const t = useTranslations("cabinetProducts");
  const tp = useTranslations("products");
  // Проверку можно сделать до подписи, а можно не делать: публикация всё равно спросит
  // её сама (ТЗ 13.1) — и отдаст из кэша, если вход не изменился, то есть лишнего вызова
  // нажатие «Проверить» не создаёт.
  const ai = useAiCheck(companyId, productId, aiCheck ?? null, locale);
  return (
    <div>
      <p className="text-sm">{t("publish.warning")}</p>
      {/* Номер паспорта — его адрес: идентификатора из контракта у нас нет, и
          выдумывать его значило бы обещать запись в сети (решение DH). */}
      <p className="mt-2 text-[13px] text-muted">
        {t("publish.number")} <span className="num">{slug}</span>
      </p>
      {draftVariants && draftVariants > 0 ? (
        <p className="mt-2 text-[13px] text-muted">{t("publish.withVariants", { count: draftVariants })}</p>
      ) : null}

      <section className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-[22px] border border-hairline bg-card p-4">
          <h2 className="text-sm font-semibold mb-2">{t("publish.cloudHeading")}</h2>
          <ul className="list-disc list-inside text-[13px] text-muted space-y-1">
            {CLOUD_FIELD_KEYS.map((key) => (
              <li key={key}>{t(`publish.cloudField.${key}`)}</li>
            ))}
          </ul>
        </div>
        <div className="rounded-[22px] border border-hairline bg-card p-4">
          <h2 className="text-sm font-semibold mb-2">{t("publish.keptHeading")}</h2>
          <ul className="list-disc list-inside text-[13px] text-muted space-y-1">
            {KEPT_FIELD_KEYS.map((key) => (
              <li key={key}>{t(`publish.keptField.${key}`)}</li>
            ))}
          </ul>
        </div>
      </section>

      {similar.length > 0 ? (
        <section className="mt-6 rounded-[22px] border border-hairline bg-card p-4">
          <h2 className="text-sm font-semibold mb-1">{t("publish.similarHeading")}</h2>
          {/* Совет, а не запрет: сходство имён мы знаем, тождество вещей — нет. */}
          <p className="text-[12px] text-muted mb-3">{t("publish.similarHint")}</p>
          <ul className="space-y-2">
            {similar.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2">
                <span className="text-[13px]">
                  {row.name}
                  {row.brand ? <span className="text-muted"> · {row.brand}</span> : null}
                </span>
                <span className="flex gap-3">
                  <Link href={`/${locale}/product/${row.slug}`} className="text-accent text-[13px]">
                    {t("publish.similarOpen")}
                  </Link>
                  <Link
                    href={`/${locale}/cabinet/companies/${companyId}/products/${row.id}`}
                    className="text-accent text-[13px]"
                  >
                    {t("publish.similarJoin")}
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {ready ? null : (
        <section className="mt-6 rounded-[22px] border border-hairline bg-card p-4">
          <h2 className="text-sm font-semibold mb-2">{t("publish.incompleteHeading")}</h2>
          <ul className="list-disc list-inside text-[13px] text-muted space-y-1">
            {missing.map((m) => (
              <li key={m}>{m.startsWith("attr:") ? tp(`attr.${m.slice(5)}`) : tp(`levelMissing.${m}`)}</li>
            ))}
          </ul>
          {fillHref ? (
            <Link href={fillHref} className="mt-3 inline-block text-accent text-[13px]">
              {t("publish.fillLink")}
            </Link>
          ) : null}
        </section>
      )}

      <div className="mt-6">
        <AiCheckPanel ai={ai} />
      </div>

      <div className="mt-6">
        <PublishConsent
          companyId={companyId}
          productId={productId}
          locale={locale}
          ready={ready}
          canSign={canSign}
          aiBlocked={ai.verdict === "BLOCK" && !ai.stale}
          onAiBlocked={ai.run}
          signedInBatch={signedInBatch}
          bannedGroup={bannedGroup}
        />
      </div>
    </div>
  );
}
