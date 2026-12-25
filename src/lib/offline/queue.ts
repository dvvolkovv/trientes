/**
 * Очередь отметок, сделанных без сети (слайс IW, ТЗ «Мобильная версия», пункт 4:
 * «отметки прихода и наличные, принятые кассиром без сети, сохраняются и отправляются,
 * когда сеть появится»).
 *
 * Очередь живёт в браузере этого устройства (`localStorage`), а не на сервере: сервера
 * в эту минуту как раз нет. Отправка повторяет **те же** серверные действия, что кнопки
 * (`markClassAttendance`, `acceptClassCash`), — второго пути записи нет (правило BI). Оба
 * действия безопасны к повтору: отметка прихода переписывает отметку, приём наличных
 * условный по `paidAt: null` (FZ) и второй чек не родит.
 */

export const OFFLINE_QUEUE_KEY = "trn.offline.queue.v1";
/** Потолок: очередь — на один зал без сети, а не на месяц. */
export const OFFLINE_QUEUE_MAX = 200;

export type OfflineItem =
  | { id: string; kind: "attendance"; bookingId: string; status: "ATTENDED" | "NO_SHOW"; at: number }
  | { id: string; kind: "cash"; bookingId: string; at: number };

type Store = Pick<Storage, "getItem" | "setItem">;

export function readQueue(store: Store): OfflineItem[] {
  try {
    const raw = store.getItem(OFFLINE_QUEUE_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? (list.filter(isItem) as OfflineItem[]) : [];
  } catch {
    return [];
  }
}

function isItem(v: unknown): boolean {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.bookingId !== "string" || typeof o.at !== "number") return false;
  if (o.kind === "cash") return true;
  return o.kind === "attendance" && (o.status === "ATTENDED" || o.status === "NO_SHOW");
}

/**
 * Поставить в очередь. Отметка прихода одной записи **заменяет** прежнюю: отложенным
 * «не пришёл», а потом «пришёл» человек имел в виду последнее. Приём наличных одной записи
 * дважды в очередь не встаёт.
 */
export function enqueue(store: Store, item: OfflineItem): OfflineItem[] {
  const list = readQueue(store).filter((x) => !(x.bookingId === item.bookingId && x.kind === item.kind));
  list.push(item);
  const next = list.slice(-OFFLINE_QUEUE_MAX);
  store.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
  return next;
}

export function removeFromQueue(store: Store, id: string): OfflineItem[] {
  const next = readQueue(store).filter((x) => x.id !== id);
  store.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(next));
  return next;
}

/**
 * Сеть ли это сорвалась, или сервер ответил. Серверное действие без сети падает
 * `TypeError` («Failed to fetch»); ответ сервера с отказом — не исключение, а `{ ok:false }`,
 * и такой отказ в очередь не ставится: сеть его не починит.
 */
export function isNetworkFailure(err: unknown, online: boolean): boolean {
  if (!online) return true;
  return err instanceof TypeError;
}

/** Событие для полоски «отложено»: очередь изменилась на этой же вкладке. */
export const OFFLINE_QUEUE_EVENT = "trn-offline-queue";
