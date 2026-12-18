/**
 * «Входящие» — сводный список дел по всем выданным очередям (слайс GX).
 *
 * Плитки очередей (AN) отвечают на вопрос «где завал», этот список — «что брать
 * сейчас»: свои дела и просроченные прежде всего. Правила здесь чистые, потому
 * что проверяются тестом, а не живым нажатием в админке.
 */
import { queueByKey, QUEUES, type QueueKey } from "./queues";
import { slaState } from "./sla";
import type { CaseSubjectType, SlaState } from "./types";

/** Потолок выборки. Назван числом на экране: молчаливое обрезание читается как «это всё». */
export const INBOX_LIMIT = 100;

export type InboxFilter = {
  /** Отбор по очереди. `null` — все выданные. */
  queue: QueueKey | null;
  /** Только дела, взятые смотрящим. */
  mine: boolean;
  /** Только просроченные. */
  late: boolean;
};

function one(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

/**
 * Разбор отбора из адреса. Очередь, которой нет или которая не выдана
 * смотрящему, читается как «без отбора» (правило DC): ссылку правят руками, а
 * пустой экран читался бы как «дел нет».
 */
export function parseInboxFilter(
  params: Record<string, string | string[] | undefined>,
  allowed: QueueKey[],
): InboxFilter {
  const raw = one(params.queue);
  const def = raw ? queueByKey(raw) : null;
  const queue = def && allowed.includes(def.key) ? def.key : null;
  return {
    queue,
    mine: one(params.mine) === "1",
    late: one(params.late) === "1",
  };
}

/** Типы дел, которые смотрящему вообще видны: только его очереди. */
export function subjectTypesFor(allowed: QueueKey[], queue: QueueKey | null): CaseSubjectType[] {
  const keys = queue ? [queue] : allowed;
  const out: CaseSubjectType[] = [];
  for (const q of QUEUES) {
    if (!keys.includes(q.key)) continue;
    for (const type of q.subjectTypes) if (!out.includes(type)) out.push(type);
  }
  return out;
}

/**
 * Условие «просрочено» для запроса. Это ускорение того же правила, которым
 * рисуется точка срока (`slaState` → `late`), а не второе понятие просрочки:
 * пока часы стоят, дело не просрочено, сколько бы ни прошло (правило AN).
 */
export function overdueWhere(now: Date) {
  return { dueAt: { lt: now }, clockStoppedAt: null };
}

const ORDER: Record<SlaState, number> = { late: 0, warn: 1, ok: 2, paused: 3 };

export type InboxRow = {
  id: string;
  dueAt: Date;
  slaSeconds: number;
  clockStoppedAt: Date | null;
};

/**
 * Порядок: просроченные первыми, дальше по остатку срока, остановленные часы в
 * конце. Сортировать запросом по `dueAt` нельзя — у дела с остановленными часами
 * срок ранний, а ждёт оно заявителя, а не проверяющего.
 */
export function sortInbox<T extends InboxRow>(rows: T[], now: Date): T[] {
  return [...rows].sort((a, b) => {
    const sa = slaState({ now, dueAt: a.dueAt, slaSeconds: a.slaSeconds, clockStoppedAt: a.clockStoppedAt });
    const sb = slaState({ now, dueAt: b.dueAt, slaSeconds: b.slaSeconds, clockStoppedAt: b.clockStoppedAt });
    if (ORDER[sa.state] !== ORDER[sb.state]) return ORDER[sa.state] - ORDER[sb.state];
    if (sa.remainingSeconds !== sb.remainingSeconds) return sa.remainingSeconds - sb.remainingSeconds;
    return a.dueAt.getTime() - b.dueAt.getTime();
  });
}

/** Адрес «Входящих» с отбором. Один автор ссылок — иначе кнопки теряют друг друга. */
export function inboxHref(locale: string, filter: InboxFilter): string {
  const parts: string[] = [];
  if (filter.queue) parts.push(`queue=${filter.queue}`);
  if (filter.mine) parts.push("mine=1");
  if (filter.late) parts.push("late=1");
  return `/${locale}/admin/inbox${parts.length ? `?${parts.join("&")}` : ""}`;
}
