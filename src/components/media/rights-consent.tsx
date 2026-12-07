"use client";

import { useTranslations } from "next-intl";

/**
 * Согласие на права при загрузке медиа (ТЗ ядра 12.7, слайс EK).
 *
 * Текст живёт **в самой галочке**, а не на странице правил, которой в проекте не
 * существует: ссылка на ненаписанную страницу была бы обманкой (решение DH). Два
 * утверждения ТЗ названы дословно — права у меня, и Trientes вправе показывать и
 * переводить. Версия согласия пишется на сервере (`MEDIA_CONSENT_VERSION`).
 *
 * Один компонент на все двери загрузки: своя копия текста в каждой разошлась бы с
 * остальными (болезнь своей копии списка локалей, уборка AU).
 */
export function MediaRightsConsent({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("mediaRights");
  return (
    <label className="flex items-start gap-2 rounded-[12px] border border-hairline bg-subtle/40 p-3 text-[12.5px] leading-snug">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-[2px] h-5 w-5 shrink-0"
      />
      <span>{t("consent")}</span>
    </label>
  );
}
