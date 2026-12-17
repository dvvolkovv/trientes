/**
 * Точки недельной линии: прореживание и округление **для показа**.
 *
 * Зачем. Ряд CoinGecko — 168 часовых точек по семнадцать знаков каждая, и он
 * уходит посетителю дважды: массивом в свойствах клиентского списка (поиск и
 * сортировка — `coin-list-client.tsx`) и отрисованным путём `d` внутри svg.
 * Живой замер главной 17.12.2026: 383 КБ длинных десятичных в данных и 548 КБ
 * атрибутов `d` на 123 монеты — больше трети всей страницы ради линии шириной
 * 120 px, где глазу доступно 120 столбиков по пикселю.
 *
 * Два правила, и оба названы вслух:
 *
 * 1. **Прореживаем выбором существующих точек, а не усреднением.** Усреднённая
 *    точка — это цена, которой не было ни в одну минуту (правило «не выдумываем
 *    числа»: `levelFor(null)` в BD, «не проверено» вместо «не сходится» в CR).
 *    Поэтому LTTB: он выбирает из ряда ту точку бакета, которая держит силуэт
 *    (наибольшая площадь треугольника с соседями), то есть суточный пик не
 *    срезается — равномерный шаг его терял бы молча.
 * 2. **Округляем до шести значащих цифр.** Эти числа идут только в линию —
 *    её высота 36 px, и относительная ошибка 1e-6 не видна ни на одном экране.
 *    Числом цена нигде не показывается: её рисует `formatPriceInCurrency` из
 *    своего поля (у значения один автор).
 *
 * Потолок точек один на оба места показа (список и бегущая строка): прежде у
 * строки лежала своя копия правила прореживания — ровно та болезнь, которой
 * уборка AU назвала «своя копия списка локалей однажды отстала на язык».
 */

/** Сколько точек оставляем линии. 120–132 px ширины — шаг около двух пикселей. */
export const LINE_POINTS = 56;

/** Значащих цифр у точки линии. */
const LINE_DIGITS = 6;

/**
 * Прореживание по LTTB (Largest Triangle Three Buckets): ряд делится на
 * `max - 2` бакета, из каждого берётся точка с наибольшей площадью треугольника
 * «прошлая выбранная — кандидат — середина следующего бакета». Первая и
 * последняя точки остаются всегда: линия обязана начинаться и кончаться там,
 * где начинается и кончается неделя.
 */
export function thinSeries(points: readonly number[], max: number): number[] {
  if (max < 3 || points.length <= max) return [...points];

  const n = points.length;
  const out: number[] = [points[0]];
  const bucket = (n - 2) / (max - 2);
  let prevIdx = 0;

  for (let i = 0; i < max - 2; i++) {
    // Середина следующего бакета — её координаты служат третьей вершиной.
    const nextStart = Math.floor((i + 1) * bucket) + 1;
    const nextEnd = Math.min(Math.floor((i + 2) * bucket) + 1, n - 1);
    let avgX = 0;
    let avgY = 0;
    const count = Math.max(1, nextEnd - nextStart);
    for (let j = nextStart; j < nextStart + count && j < n; j++) {
      avgX += j;
      avgY += points[j];
    }
    avgX /= count;
    avgY /= count;

    const start = Math.floor(i * bucket) + 1;
    const end = Math.min(Math.floor((i + 1) * bucket) + 1, n - 1);
    const prevX = prevIdx;
    const prevY = points[prevIdx];
    let bestIdx = start;
    let bestArea = -1;
    for (let j = start; j < end; j++) {
      const area = Math.abs(
        (prevX - avgX) * (points[j] - prevY) - (prevX - j) * (avgY - prevY),
      );
      if (area > bestArea) {
        bestArea = area;
        bestIdx = j;
      }
    }
    out.push(points[bestIdx]);
    prevIdx = bestIdx;
  }

  out.push(points[n - 1]);
  return out;
}

/** Округление точки линии до шести значащих цифр. */
export function roundForLine(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  return Number(value.toPrecision(LINE_DIGITS));
}

/**
 * Ряд, готовый к отправке посетителю: прорежен и округлён. Одна точка линией
 * не рисуется — такой ряд это `null`, как и отсутствующий (правило
 * `sparklineFromPoints`).
 */
export function thinLinePoints(
  points: readonly number[] | null | undefined,
): number[] | null {
  if (!points || points.length < 2) return null;
  return thinSeries(points, LINE_POINTS).map(roundForLine);
}

/**
 * Строка списка монет, готовая к отправке в браузер.
 *
 * Клиентский список (поиск и сортировка) получает строки свойствами, то есть
 * **каждое** их поле уезжает посетителю целиком. Поэтому прореживание — не
 * любезность, а условие показа, и забыть его нельзя по построению: тип строки
 * получает метку, которую ставит только `thinRowsForList`. Передать сырые
 * строки в список не компилируется — то же правило, которым `canWrite` требует
 * раздел, а `offerVisible` обязательное поле свёртки.
 */
declare const listReady: unique symbol;
export type ListRowForClient<T> = T & { readonly [listReady]: true };

/** Прореживает недельную линию каждой строки. Исходные строки не правит. */
export function thinRowsForList<T extends { sparkline7d: number[] | null }>(
  rows: readonly T[],
): ListRowForClient<T>[] {
  return rows.map(
    (r) => ({ ...r, sparkline7d: thinLinePoints(r.sparkline7d) }) as ListRowForClient<T>,
  );
}

/**
 * Путь линии в компактной записи.
 *
 * Два решения о весе, и оба видны глазом только в числе байтов:
 * координаты округляются до **десятой доли пикселя** (линия шириной 120 px —
 * точнее экрану не нужно), а команда `L` пишется **один раз**: SVG разрешает
 * перечислять следующие пары координат подряд. Ровный ряд (все цены равны)
 * рисуется по середине — делить на нулевой размах нельзя.
 */
export function linePath(
  points: readonly number[],
  width: number,
  height: number,
): string {
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  const stepX = width / (points.length - 1);
  const xy = (v: number, i: number) => {
    const x = (i * stepX).toFixed(1).replace(/\.0$/, "");
    const y = (height - ((v - min) / range) * height).toFixed(1).replace(/\.0$/, "");
    return `${x},${y}`;
  };
  return `M${xy(points[0], 0)}L${points.slice(1).map((v, i) => xy(v, i + 1)).join(" ")}`;
}
