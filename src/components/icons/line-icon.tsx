/**
 * Компонент линейного знака. Сами пути — в `src/lib/ui/line-icons.ts`: реестр
 * плиток кабинета (`src/lib/cabinet/*-nav.ts`) называет знак именем из набора и
 * живёт в `lib`, куда модуль с разметкой тащить незачем (правило BB: чистая
 * мелочь, нужная обеим сторонам, живёт в своём модуле).
 */
import { LINE_ICON_DOTS, LINE_ICON_PATHS, type LineIconName } from "@/lib/ui/line-icons";

export type { LineIconName };

export function LineIcon({
  name,
  className = "h-[18px] w-[18px] shrink-0",
}: {
  name: LineIconName;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d={LINE_ICON_PATHS[name]} />
      {(LINE_ICON_DOTS[name] ?? []).map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={1.5} fill="currentColor" stroke="none" />
      ))}
    </svg>
  );
}
