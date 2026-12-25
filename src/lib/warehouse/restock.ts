/**
 * Задача «доложить со склада» (слайс IQ, ТЗ аналитика «Путь продавца», шаг 9: «когда
 * остаток на полке ниже порога — задача «доложить со склада»; когда мало на складе —
 * черновик заказа поставщику»).
 *
 * Вторую половину шага делает ночной прогон автозаказа (BI) по `ReorderRule`. Здесь —
 * первая: полка пустеет, а на своём складе товар есть. Порог — тот же
 * `ProductOffer.stockLowQty`, которым витрина говорит «осталось мало» (EX) и список
 * товаров ставит стадию «мало осталось» (IP): своего числа рядом не заводим, иначе
 * «мало» на экране и «мало» в задаче разошлись бы.
 *
 * Правило чистое и под тестом; базу читает `restock-sweep.ts`.
 */

export type RestockShelf = {
  warehouseId: string;
  name: string;
  pointId: string | null;
  /** Доступный остаток на этой полке (просрочка и отзыв не в счёт — правило EY). */
  qty: number;
};

export type RestockInput = {
  /** Порог «мало» у предложения. `null` — продавец его не назвал, и задачи нет. */
  lowQty: number | null;
  /** Полки, где товар **уже лежал** (строка остатка есть): на чужую полку не зовём. */
  shelves: readonly RestockShelf[];
  /** Доступный остаток на своих складах, кроме полок. */
  storeQty: number;
  /** Полки, по которым уже есть открытая задача с этим товаром. */
  openTaskShelves: ReadonlySet<string>;
};

export type RestockNeed = RestockShelf & { storeQty: number; lowQty: number };

/**
 * Какие полки пора пополнить. Порядок: сперва самые пустые — потолок задач в сутки
 * общий с людьми (BF), и если он кончится, пусть кончится на менее срочном.
 */
export function restockNeeds(input: RestockInput): RestockNeed[] {
  if (input.lowQty === null || input.lowQty < 0) return [];
  // Склад пуст — доложить нечем, и это работа автозаказа поставщику (BI), а не
  // поручение кладовщику: задача, которую нельзя выполнить, приучает их не читать.
  if (input.storeQty <= 0) return [];
  const lowQty = input.lowQty;
  return input.shelves
    .filter((s) => s.qty <= lowQty && !input.openTaskShelves.has(s.warehouseId))
    .sort((a, b) => a.qty - b.qty)
    .map((s) => ({ ...s, storeQty: input.storeQty, lowQty }));
}
