import { LINE_POINTS, linePath, thinSeries } from "@/lib/sparkline-points";

export function Sparkline({
  points,
  width = 120,
  height = 36,
  gradientId,
  stroke = "var(--color-accent)",
  strokeWidth = 1.5,
  className,
}: {
  points: number[] | null | undefined;
  width?: number;
  height?: number;
  // Pass a stable id inside client components — a random one differs between
  // the server and the client render and trips hydration.
  gradientId?: string;
  stroke?: string;
  strokeWidth?: number;
  /**
   * Размер классом вместо атрибутов. Нужен там, где один и тот же график
   * показывается на двух ширинах (список монет): с атрибутами пришлось бы
   * рисовать его дважды — по разу на каждую ширину, — и обе копии уходили бы
   * по проводу. `viewBox` остаётся прежним, поэтому форма не меняется.
   */
  className?: string;
}) {
  if (!points || points.length < 2) {
    return className ? (
      <div className={`${className} opacity-30`} />
    ) : (
      <div style={{ width, height }} className="opacity-30" />
    );
  }
  // Прореживание тем же правилом, что готовит точки к отправке: оно
  // идемпотентно, поэтому прорежённый ряд остаётся как есть, а сырой (чужой
  // вызов, забывший `thinLinePoints`) не превращается в путь на две тысячи
  // знаков. Автор правила формы один — `src/lib/sparkline-points.ts`.
  const shown = thinSeries(points, LINE_POINTS);
  const line = linePath(shown, width, height);
  // Closed path for gradient fill (line, then down to baseline, then close).
  const fillPath = `${line} L${width},${height} L0,${height} Z`;
  const uid = gradientId ?? `spark-${Math.random().toString(36).slice(2, 8)}`;
  return (
    <svg
      {...(className ? { preserveAspectRatio: "none" } : { width, height })}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden
      className={className ? `${className} overflow-visible` : "overflow-visible"}
    >
      <defs>
        <linearGradient id={uid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.24" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={fillPath} fill={`url(#${uid})`} />
      <path
        d={line}
        fill="none"
        stroke={stroke}
        strokeWidth={strokeWidth}
        // Растянутый по классу график не должен менять толщину линии.
        vectorEffect="non-scaling-stroke"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
