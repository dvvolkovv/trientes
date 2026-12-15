"use client";

import { useTranslations } from "next-intl";
import { ADMIN_PILL, adminChoiceLook } from "@/lib/admin-ui";
import { VISIBILITY_LEVELS, type PersonFieldKey, type VisibilityLevel } from "@/lib/person/profile";

/**
 * «Кто это видит» — своя строка под полем (вариант A, согласован владельцем
 * 15.12.2026).
 *
 * До этого уровень стоял `<select>`'ом в одной строке с подписью поля и
 * прижимался вправо: отступа снизу у него не было — он лежал на поле ввода, —
 * а длинное слово система резала хвостом («Предприяти⌄»). Раскладка при этом
 * плясала: у коротких подписей выбор был справа, у длинных переносился влево.
 *
 * Теперь строка своя, значок глаза слева, три пилюли по содержимому. Выбранное
 * читается взглядом, без нажатия и без обрезанных слов.
 */
export function VisibilityPills({
  field,
  value,
  onChange,
}: {
  field: PersonFieldKey;
  value: VisibilityLevel;
  onChange: (next: VisibilityLevel) => void;
}) {
  const t = useTranslations("cabinet.person");
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="shrink-0 text-[12px] text-muted" aria-hidden>
        {/* Значок, а не слово «Видно:»: слово съедало треть строки, и пилюли
            уезжали на второй ряд даже там, где помещались. */}
        <EyeIcon />
      </span>
      <span className="sr-only">{t("levelFor", { field: t(`field.${field}`) })}</span>
      <div className="flex min-w-0 flex-wrap gap-1.5">
        {VISIBILITY_LEVELS.map((level) => {
          const active = level === value;
          const look = adminChoiceLook(null, active);
          return (
            <button
              key={level}
              type="button"
              aria-pressed={active}
              className={`${ADMIN_PILL} ${look.className}`}
              onClick={() => onChange(level)}
            >
              {t(`level.${level}`)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function EyeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z" />
      <circle cx="12" cy="12" r="2.6" />
    </svg>
  );
}
