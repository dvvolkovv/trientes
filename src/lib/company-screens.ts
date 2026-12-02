/**
 * Три экрана предприятия: навигатор — карточка — витрина (ТЗ от 29.11.2026, § 10).
 *
 * Карточка всегда в середине, потому что с неё человек и начинает: он пришёл
 * посмотреть, что это за предприятие. Слева карта («где это»), справа витрина
 * («что продают»). Порядок — единственная причина, по которой правило живёт
 * отдельным модулем: его читают и полоса переключателей, и разбор свайпа, и
 * кнопка «Назад» в навигаторе; вторая копия порядка разошлась бы с первой, как
 * уже расходился список локалей (уборка AU).
 *
 * Экраны — **отдельные страницы**, а не вкладки внутри карточки (так в ТЗ):
 * свайп переводит по адресу, а не прячет разметку. Поэтому модуль возвращает
 * адреса, а не состояние.
 */

export type CompanyScreen = "nav" | "card" | "showcase";

/** Порядок слева направо. Середина — карточка. */
const ORDER: CompanyScreen[] = ["nav", "card", "showcase"];

/**
 * Какие экраны есть у этого предприятия.
 *
 * Навигатора нет вовсе, если ни одна точка не стоит на карте: кнопка-обманка
 * хуже её отсутствия (правило BI), а свайп в пустоту человек прочтёт как
 * «заело».
 */
export function companyScreens(hasMapPoint: boolean): CompanyScreen[] {
  return hasMapPoint ? ORDER : ORDER.filter((s) => s !== "nav");
}

/**
 * Адрес экрана. У навигатора он несёт и точку, и обратный путь (`from`): без
 * него с карты некуда вернуться — ровно та жалоба владельца, что «из
 * криптонавигатора нельзя вернуться на предыдущую страницу».
 */
export function companyScreenHref(
  screen: CompanyScreen,
  { locale, companyId, mapPointId }: { locale: string; companyId: string; mapPointId: string | null },
): string | null {
  if (screen === "card") return `/${locale}/companies/${companyId}`;
  if (screen === "showcase") return `/${locale}/companies/${companyId}/showcase`;
  if (!mapPointId) return null;
  return `/${locale}/crypto-map?point=${mapPointId}&from=${companyId}`;
}

/**
 * Сосед по направлению жеста. `dir = 1` — палец повёл влево, то есть следующий
 * экран справа. За крайним экраном соседа нет: лист упирается, а не прыгает по
 * кругу — круг на трёх экранах читается как потеря места.
 */
export function nextCompanyScreen(
  screens: CompanyScreen[],
  current: CompanyScreen,
  dir: 1 | -1,
): CompanyScreen | null {
  const at = screens.indexOf(current);
  if (at < 0) return null;
  return screens[at + dir] ?? null;
}

/** Жест короче — это не листание, а дрожание пальца при прокрутке. */
export const SCREEN_SWIPE_MIN_DX = 60;
/** Горизонтальным считается жест, заметно длиннее по оси X. */
export const SCREEN_SWIPE_AXIS_RATIO = 1.2;

/**
 * Считать ли жест переходом на соседний экран.
 *
 * Порог здесь **больше**, чем у листалки внутри карточки точки (8 px): там
 * страница меняется внутри одного окна, а здесь уходит целый адрес, и нечаянный
 * переход означает потерю места на странице. Дрожание при вертикальной прокрутке
 * отсекается тем же правилом перевеса оси, что в листалке.
 */
export function claimsScreenSwipe({ dx, dy }: { dx: number; dy: number }): boolean {
  if (Math.abs(dx) < SCREEN_SWIPE_MIN_DX) return false;
  return Math.abs(dx) > Math.abs(dy) * SCREEN_SWIPE_AXIS_RATIO;
}
