"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { QrCodeSvg } from "@/components/qr-button";
import { ShareButton } from "@/components/share-button";
import { createRecommendation } from "@/app/actions/referrals";

/**
 * Кнопка «Рекомендовать» (слайс GI, ТЗ универсального профиля).
 *
 * Рисуется только когда у ведущего продавца есть ставка: «без неё кнопка работает как
 * обычное «Поделиться»» (ТЗ дословно) — то есть рядом остаётся та самая кнопка
 * «Поделиться», и второй, ничего не обещающей, мы не заводим (правило BI).
 *
 * Ссылка создаётся **нажатием**, а не заранее: она живёт сутки и одноразова, и
 * заготовленная на всякий случай сгорела бы, не дождавшись, пока её перешлют.
 */
export function RecommendButton({
  productId,
  companyId,
  productName,
  percent,
  origin,
  locale,
  className,
  panelClassName,
}: {
  productId: string;
  companyId: string;
  productName: string;
  percent: number;
  /** Адрес сайта: ссылку человек пересылает, и относительный путь в чужом мессенджере мёртв. */
  origin: string;
  locale: string;
  className?: string;
  panelClassName?: string;
}) {
  const t = useTranslations("referrals");
  const [pending, start] = useTransition();
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  return (
    <>
      <button
        type="button"
        disabled={pending}
        className={className}
        onClick={() =>
          start(async () => {
            setError(null);
            const res = await createRecommendation({ productId, companyId });
            if (!res.ok) {
              setError(t(`error.${res.reason}`));
              return;
            }
            setLink({ url: `${origin}/${locale}/r/${res.code}`, expiresAt: res.expiresAt });
          })
        }
      >
        {pending ? t("creating") : t("recommend")}
      </button>
      {error ? <p className={`${panelClassName ?? ""} text-sm text-red-600`}>{error}</p> : null}
      {link ? (
        <div className={`${panelClassName ?? ""} space-y-3 rounded-2xl border border-border p-3`}>
          <p className="text-sm font-semibold">{t("linkReady", { percent })}</p>
          <p className="num break-all text-xs text-muted">{link.url}</p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-accent px-4 text-center text-sm font-semibold text-black"
              onClick={() => {
                void navigator.clipboard?.writeText(link.url);
                setCopied(true);
              }}
            >
              {copied ? t("copied") : t("copy")}
            </button>
            <ShareButton
              payload={{ title: productName, text: t("shareText", { product: productName }), url: link.url }}
              className="inline-flex min-h-12 items-center justify-center rounded-xl border border-border px-4 text-center text-sm font-semibold"
              panelClassName="col-span-2"
            />
          </div>
          <div className="flex justify-center">
            <QrCodeSvg text={link.url} label={t("qrLabel")} size={180} />
          </div>
          {/* Сутки — так в ТЗ: не дождалась покупки, сгорела; рекомендовать снова — новая
              ссылка. Срок назван прямо, иначе человек пришлёт её через неделю. */}
          <p className="text-[11px] leading-snug text-muted">{t("linkNote")}</p>
        </div>
      ) : null}
    </>
  );
}
