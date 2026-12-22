import type { CSSProperties } from "react";

/**
 * Правила вида админки в одном месте, а не россыпью по экранам.
 *
 * Два требования владельца (17.11): действие — всегда кнопка, а не подчёркнутое
 * слово (пальцем в слово не попасть), и содержимое идёт колонкой по центру —
 * на телефоне и на компьютере одинаково, компьютер просто шире.
 */

/** Высота 48 px — выше порога 44 px, который считается пригодным для пальца. */
export const ADMIN_BUTTON =
  "flex h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-accent px-4 text-sm font-semibold text-accent-foreground transition-opacity hover:opacity-90 disabled:opacity-40";

export const ADMIN_BUTTON_SECONDARY =
  "flex h-12 w-full items-center justify-center gap-2 rounded-[14px] border border-hairline bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:bg-card-alt disabled:opacity-40";

/**
 * Кнопка, которой сейчас нечего делать (просьба владельца 15.12.2026:
 * «притушить, пока уже сохранено»). Не `disabled` у обычной кнопки: та даёт
 * ту же оранжевую заливку в полсилы, то есть всё равно кричит. Здесь другой
 * **вид** — обводка и приглушённая подпись, — поэтому «работы нет» читается
 * без цвета и без наведения.
 *
 * Кнопку при этом не прячем: человек должен видеть, что она есть и что для
 * неё сейчас нет работы, иначе исчезнувшая кнопка читается как поломка
 * (правило BG о погасшей без объяснения кнопке).
 */
export const ADMIN_BUTTON_QUIET =
  "flex h-12 w-full items-center justify-center gap-2 rounded-[14px] border border-hairline bg-card px-4 text-sm font-semibold text-muted cursor-default";

/**
 * Главное действие формы: кричит ровно тогда, когда есть что сохранять.
 * Правило одно на проект — своя копия «если менялось, то ярко» в каждой форме
 * разошлась бы первой же правкой (болезнь AU).
 */
export function saveButtonClass(dirty: boolean): string {
  return dirty ? ADMIN_BUTTON : ADMIN_BUTTON_QUIET;
}

export const ADMIN_BUTTON_DANGER =
  "flex h-12 w-full items-center justify-center gap-2 rounded-[14px] border border-down/40 bg-transparent px-4 text-sm font-semibold text-down transition-colors hover:bg-down/10 disabled:opacity-40";

/** Колонка содержимого: по центру всегда, на большом экране просто шире. */
export const ADMIN_COLUMN = "mx-auto w-full max-w-[1100px] px-4 md:px-6";

/** Квадратная плитка со скруглением 22 px. */
export const ADMIN_TILE =
  "relative flex aspect-square flex-col justify-between overflow-hidden rounded-[22px] border border-hairline bg-card p-4";

/**
 * Та же плитка, но содержимое собрано по центру (слайс BU): у плитки
 * предприятия сверху логотип, под ним имя и числа, и `justify-between`
 * растаскивал бы их по углам.
 */
/**
 * Плитка выбора внутри формы (слайс DG): тот же вид, но без квадратной пропорции.
 * Шесть квадратных плиток на телефоне занимают два экрана, а выбор типа позиции —
 * первый шаг заведения паспорта: он обязан быть видим целиком.
 */
export const ADMIN_TILE_CHOICE =
  "relative flex min-h-[84px] w-full flex-col justify-start overflow-hidden rounded-[22px] border border-hairline bg-card p-3 text-start transition-colors hover:border-accent";

export const ADMIN_TILE_CENTERED =
  "relative flex aspect-square flex-col items-center justify-center overflow-hidden rounded-[22px] border border-hairline bg-card p-4";

/** Цвет точки срока. */
export const SLA_DOT: Record<"ok" | "warn" | "late" | "paused", string> = {
  ok: "bg-up",
  warn: "bg-[#e2a33c]",
  late: "bg-down",
  paused: "bg-muted",
};

/**
 * Кнопка полосы разделов. Высота одна у всех (44 px — порог пальца), активная
 * отличается заливкой, а не высотой: подчёркивание снизу (`-mb-px`) и делало
 * содержимое полосы выше её самой, отчего полоса получала свою вертикальную
 * прокрутку и болталась пальцем.
 */
export const ADMIN_TAB =
  "flex h-11 shrink-0 items-center rounded-full border px-4 text-[13px] font-semibold uppercase tracking-wider transition-colors";

/**
 * Полоса разделов. `overflow-y: hidden` прямо — иначе `overflow-x: auto` делает
 * вторую ось прокручиваемой само собой; `touch-action: pan-x` — чтобы жест
 * пальцем по полосе не отдавался вертикали (тот же приём, что `pan-y` на корне
 * карточки точки навигатора).
 */
export const ADMIN_TAB_STRIP =
  // Полоса переносится на любой ширине и вбок не прокручивается.
  //
  // Прежде на телефоне она прокручивалась со спрятанной полоской, и живой замер
  // 22.12.2026 показал цену: пять групп занимают 886 px в окне 358 px, то есть
  // кнопка «Деньги и споры» (а за ней лояльность) стояла за правым краем
  // целиком — владелец обошёл всю админку с iPhone и раздела не нашёл. Скрытая
  // кнопка читается как отсутствующая (правила BG и BK), а высокая полоса — это
  // всего лишь высокая полоса. На широком экране перенос стоял с слайса GX ровно
  // по той же причине («Analytics» уходил за край), и второго правила для узкого
  // экрана быть не должно.
  "flex flex-wrap gap-2 px-4 py-1 md:px-0";

/**
 * Вид выбора — кнопки раздела в шапке и плитки фильтра — одним правилом — его читают полоса админки,
 * ряды фильтров и образец на странице «Вид разделов». Своя копия правил вида в
 * проекте уже однажды расходилась, поэтому правило одно.
 *
 * Нажатая отличается **яркостью контура**: цвет в полную силу плюс второй контур
 * тенью (линия вдвое толще), ненажатая несёт тот же цвет вполсилы. Тенью, а не
 * `border-2`: толщина рамки меняет внутренний размер кнопки, и строка дёргалась
 * бы при переключении — ровно та болезнь, от которой полосу уже лечили.
 */
export function adminChoiceLook(
  hex: string | null | undefined,
  active: boolean,
): { style?: CSSProperties; className: string } {
  if (!hex) {
    return {
      className: active
        ? "border-accent bg-accent/15 text-foreground shadow-[0_0_0_1px_var(--color-accent)]"
        : "border-hairline text-muted hover:border-accent/60 hover:text-foreground",
    };
  }
  return {
    // Цвет из закрытой палитры, не из ввода человека, поэтому он идёт стилем:
    // Tailwind не умеет классов, которых нет при сборке.
    style: active
      ? { borderColor: hex, backgroundColor: `${hex}26`, boxShadow: `0 0 0 1px ${hex}` }
      : { borderColor: `${hex}8c` },
    className: active ? "text-foreground" : "text-muted hover:text-foreground",
  };
}


/**
 * Пилюля выбора внутри формы — «кто это видит», «за сколько предупредить» и
 * прочие наборы из двух-четырёх коротких ответов (слайс GM).
 *
 * Заведена вместо `<select>`: список рисует система, его ширину задать нельзя,
 * и длинное слово в нём обрезается хвостом («Предприяти⌄» на живом экране
 * профиля), а сам он на узкой колонке налезал на поле ввода. Пилюли переносятся
 * на вторую строку и ничего не режут.
 *
 * Высота 44 px — порог пальца, тот же, что у кнопки полосы разделов; цвет
 * выбранной берёт `adminChoiceLook`, то есть правило «нажатое отличается
 * яркостью контура» в проекте по-прежнему одно.
 */
export const ADMIN_PILL =
  "inline-flex h-11 shrink-0 items-center rounded-full border px-3 text-[13px] font-semibold transition-colors";

/**
 * Плитка фильтра внутри раздела. Не кнопка полосы: полосу листают вбок, а
 * просьба владельца прямо об этом — «на телефоне не очень, лучше снизу вверх».
 * Сетка переносит плитки вниз, и боковой прокрутки на экране не остаётся вовсе.
 *
 * Высота минимальная, а не квадрат как у плиток очередей: квадрат на телефоне
 * съедает пол-экрана ещё до первой строки списка.
 */
export const ADMIN_FILTER_TILE =
  "flex min-h-[72px] flex-col justify-center gap-1.5 rounded-[18px] border bg-card px-4 py-3 transition-colors";

export const ADMIN_FILTER_GRID = "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4";

/**
 * Шторка выбора в шапке — язык и валюта.
 *
 * Фон непрозрачный и своей плиткой у каждого ответа: прежде шторка языков
 * висела прозрачной (цвет `popover` в теме заведён не был, и `bg-popover` не
 * давал ничего), сквозь неё читались ссылки подвала, а строка была 32 px —
 * ниже порога пальца. Правило одно на обе шторки: своя копия вида разошлась бы
 * с первой.
 */
export const SWITCHER_MENU =
  "w-[min(21rem,calc(100vw-1.5rem))] rounded-[18px] border-hairline bg-card p-2 shadow-[0_18px_40px_rgba(0,0,0,0.45)]";

export const SWITCHER_GRID = "grid grid-cols-2 gap-2";

/** Плитка ответа в такой шторке: тот же порог пальца, что у пилюли выбора. */
export const SWITCHER_TILE =
  "h-11 w-full cursor-pointer justify-center rounded-[14px] border px-2 text-[13px] font-semibold focus:bg-card-alt";

/**
 * Переключатель-плитка: «включено» и «выключено» одним видом на весь проект
 * (слайс GF). Таких пар в кабинете уже полдюжины — формат направления, «от чьего
 * имени», «свободен / занят», — и собранные руками они расходились по цвету
 * подложки и по скруглению; именно из таких мелочей складывается разнобой,
 * о котором просил владелец 13 декабря.
 *
 * Нажатый — заливка цветом выделения, отпущенный — рамка волоском: разница
 * видна и без цвета (у кнопки стоит `aria-pressed`).
 */
export const ADMIN_TOGGLE_ON =
  "flex min-h-12 items-center justify-center rounded-[14px] border border-accent bg-accent/10 px-3 text-center text-[13px] font-semibold transition-colors";
export const ADMIN_TOGGLE_OFF =
  "flex min-h-12 items-center justify-center rounded-[14px] border border-hairline bg-card px-3 text-center text-[13px] font-semibold text-muted-strong transition-colors hover:border-accent/60";

/**
 * Плитка выбора уровня доступа в матрице прав (починка 11.12.2026). Ниже плитки
 * фильтра (52 px против 72) по числу: уровней четыре на каждую из двенадцати
 * очередей, то есть сорок восемь плиток на экране, и квадратом это был бы
 * свиток на три экрана. 52 px выше порога пальца 44 px.
 */
export const ADMIN_LEVEL_TILE =
  "flex min-h-[52px] items-center justify-center rounded-[14px] border bg-card px-2 py-2 transition-colors";
