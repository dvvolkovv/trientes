/**
 * Вид полей формы паспорта: два класса, которыми пользуются и сами секции, и студия
 * картинок (слайс GL).
 *
 * Свой модуль, чтобы не было кольца импортов: секции рисуют студию, а студия — те же
 * поля. Кольцо в ESM работает, но даёт `undefined` у константы, инициализированной
 * позже, — и ровно в этом месте это была бы невидимая на сборке поломка.
 */
export const INPUT = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";
export const LABEL = "text-[12px] uppercase tracking-[0.14em] text-muted";
