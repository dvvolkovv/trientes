import Link from "next/link";

/**
 * Значок «ℹ Что это?» у плитки и у шага мастера (ТЗ аналитика).
 *
 * Это **ссылка-сиблинг, а не кнопка внутри плитки**: плитка целиком `<Link>`, и
 * вложенная ссылка внутри `<a>` невалидна по разметке и ломает нажатие обеих.
 * Поэтому обёртка `relative`, в ней плитка и значок рядом.
 *
 * Круг виден 28 px, а поле нажатия 40 px: это второстепенное действие в углу
 * плитки 173 px, и полноразмерная кнопка 44 px съела бы место у самой плитки —
 * зато промахнуться мимо неё трудно.
 */
export function HelpLink({
  href,
  label,
  className,
}: {
  href: string;
  /** Подпись для чтения с экрана: «Что это?» плюс имя раздела. */
  label: string;
  className?: string;
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      className={`absolute end-1.5 top-1.5 z-10 flex h-10 w-10 items-center justify-center rounded-full text-muted transition-colors hover:text-accent ${className ?? ""}`}
    >
      <span className="flex h-7 w-7 items-center justify-center rounded-full border border-hairline bg-card text-[13px] font-bold leading-none">
        i
      </span>
    </Link>
  );
}

/** Обёртка плитки: её позиционирование и есть место под значок. */
export const HELP_TILE_WRAP = "relative";
