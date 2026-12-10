/**
 * Движение, зависящее от направления письма (слайс FH, ТЗ 21).
 *
 * Логические утилиты Tailwind переворачивают **вёрстку** сами, а жест и прокрутку —
 * нет: палец влево у латинского читателя значит «дальше», у арабского — «назад», и
 * `scrollLeft` в правом письме браузер считает от правого края (в хромоподобных —
 * отрицательным). Поэтому правила собраны здесь чистыми функциями и накрыты тестом:
 * в компоненте их не воспроизвести глазом, а ошибка видна только на арабском экране.
 */
import type { TextDir } from "@/lib/locales";

/** Куда ведёт жест: `1` — к следующему экрану, `-1` — к предыдущему. */
export function swipeStep(dx: number, dir: TextDir): 1 | -1 {
  const forward = dir === "rtl" ? dx > 0 : dx < 0;
  return forward ? 1 : -1;
}

/** Номер слайда по прокрутке. `scrollLeft` в правом письме отрицателен — берём модуль. */
export function trackIndex(scrollLeft: number, clientWidth: number): number {
  return Math.round(Math.abs(scrollLeft) / Math.max(1, clientWidth));
}

/** Куда прокрутить дорожку, чтобы показать слайд `index`. */
export function trackTarget(index: number, clientWidth: number, dir: TextDir): number {
  const offset = index * clientWidth;
  return dir === "rtl" ? -offset : offset;
}

/** Смещение дорожки страниц: в правом письме страницы идут от правого края. */
export function deckOffset(index: number, width: number, dir: TextDir): number {
  return dir === "rtl" ? index * width : -index * width;
}

/**
 * Направление письма живой страницы.
 *
 * Клиентскому обработчику жеста локаль не передаётся через полдюжины свойств —
 * направление уже стоит на `<html>` (корневая раскладка под отрезком локали). До
 * первой отрисовки в браузере функции нет чего читать, и она отвечает «слева
 * направо»: обработчики жестов работают после монтирования, а в саму разметку это
 * значение не попадает — иначе расходились бы сервер и браузер.
 */
export function documentDir(): TextDir {
  if (typeof document === "undefined") return "ltr";
  return document.documentElement.getAttribute("dir") === "rtl" ? "rtl" : "ltr";
}
