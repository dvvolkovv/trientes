import { useTranslations } from "next-intl";
import type { DutyState } from "@/lib/specialists/profile";

/**
 * «Свободен сейчас / занят / вне графика / не знаем» одной плашкой.
 *
 * Своим модулем, а не копией разметки в каждом месте: цвет тут несёт смысл
 * (зелёный — можно звать сейчас), и две копии правила разошлись бы — ровно как
 * уже расходился список локалей (уборка AU). Плашку рисуют публичная карточка
 * (DB) и каталог (DC).
 */
export function DutyPill({ duty }: { duty: DutyState }) {
  const t = useTranslations();
  const tone =
    duty === "free"
      ? "border-up/50 bg-up/10 text-up"
      : duty === "busy"
        ? "border-down/50 bg-down/10 text-down"
        : "border-hairline bg-card-alt text-muted";
  return (
    <span className={`rounded-full border px-3 py-1 text-[12px] font-semibold ${tone}`}>
      {t(`specialist.duty.${duty}`)}
    </span>
  );
}
