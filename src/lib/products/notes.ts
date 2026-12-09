/**
 * Заметки на блоке паспорта (ТЗ WPP 6.1: «комментарии прямо к полю или блоку»), слайс FF.
 * Чистые правила, без Prisma.
 *
 * Общего чата паспорта нет, и это не забывчивость: пятой модели непрочитанного в проекте
 * не заводим (отказ ED, прежде — BP, BQ, DB), а у разговора должен быть предмет. Предмет
 * здесь — блок, как нитка BQ привязана к покупателю, обсуждение BF — к задаче, а переписка
 * EW — к заказу. **Счётчика непрочитанного у заметок нет**: позвать человека можно
 * упоминанием (весть каналами) или задачей (исполнитель и срок), и на экране это сказано
 * словами.
 *
 * Разбор упоминаний взят **импортом** у чата команды (`company-chat/rules`): класс знаков
 * логина один на подстановку и на разбор, и вторая копия того же правила уже однажды
 * расходилась (дефект BP — чип вставлял то, чего разбор не ловил).
 */
import { isProductBlock, type ProductBlock } from "@/lib/products/blocks";
import { hasLink } from "@/lib/promos/rules";
import { parseMentions, type ChatMember } from "@/lib/company-chat/rules";

/** Длина заметки — та же, что у комментария задачи (`COMMENT_CHARS`, BF). */
export const NOTE_CHARS = 2000;
/** Живых (незакрытых) заметок на паспорт: сторож, а не норма. */
export const MAX_OPEN_NOTES = 200;
/** Заметок в сутки на предприятие; счёт по журналу и до работы (приём BC). */
export const DAILY_NOTES = 100;
/** Упоминаний в одной заметке: больше — это рассылка, а не разговор. */
export const MAX_MENTIONS = 10;

export type NoteReason =
  | "block_invalid"
  | "body_required"
  | "body_too_long"
  | "body_has_link"
  | "too_many_mentions"
  | "open_limit"
  | "daily_limit";

type Ok = { ok: true; block: ProductBlock; body: string };
type Bad = { ok: false; reason: NoteReason };

export function validateNote(
  input: { block: unknown; body: string },
  ctx: { openCount: number; todayCount: number; mentions: number },
): Ok | Bad {
  if (!isProductBlock(input.block)) return { ok: false, reason: "block_invalid" };
  const body = input.body.trim();
  if (!body) return { ok: false, reason: "body_required" };
  if (body.length > NOTE_CHARS) return { ok: false, reason: "body_too_long" };
  // Ссылок не принимаем (правило BG): заметку читает человек из другой организации, и
  // ссылка в нашем письме — наша ответственность.
  if (hasLink(body)) return { ok: false, reason: "body_has_link" };
  if (ctx.mentions > MAX_MENTIONS) return { ok: false, reason: "too_many_mentions" };
  if (ctx.openCount >= MAX_OPEN_NOTES) return { ok: false, reason: "open_limit" };
  if (ctx.todayCount >= DAILY_NOTES) return { ok: false, reason: "daily_limit" };
  return { ok: true, block: input.block, body };
}

/**
 * Кого звать. Упоминать можно только того, кто этот паспорт видит: членов команды стюарда
 * и членов подключённых организаций (ED). Чужой логин остаётся текстом; себя не зовём.
 */
export function noteMentions(
  body: string,
  people: readonly ChatMember[],
  authorUserId: string | null,
): string[] {
  return parseMentions(body, people, authorUserId);
}

export type NoteRow = {
  authorUserId: string | null;
  companyId: string;
  resolvedAt: Date | null;
};

export type NoteViewer = {
  userId: string;
  /** Человек работает в предприятии-стюарде **и** вправе править паспорт. */
  stewardEditor: boolean;
};

/**
 * Кто вправе закрыть заметку. Автор — потому что это его вопрос; у стюарда — тот, кто
 * **правит** паспорт: «вопрос снят» означает «мы это сделали», а сделать может правящий.
 * Живой прогон поймал, что прежнее правило отдавало закрытие любому зрителю: товаровед с
 * `products: VIEW` гасил заметку чужой организации.
 *
 * Текст при этом не правится (правило BP): правка меняет смысл сказанного под ней,
 * поэтому у заметки два состояния, а не редактор.
 */
export function canResolveNote(note: NoteRow, viewer: NoteViewer): boolean {
  if (note.resolvedAt) return false;
  if (viewer.stewardEditor) return true;
  return note.authorUserId !== null && note.authorUserId === viewer.userId;
}

/** Снять закрытие вправе тот же, кто вправе его поставить: вопрос вернулся. */
export function canReopenNote(note: NoteRow, viewer: NoteViewer): boolean {
  if (!note.resolvedAt) return false;
  if (viewer.stewardEditor) return true;
  return note.authorUserId !== null && note.authorUserId === viewer.userId;
}

/**
 * Заготовки задач по паспорту (ТЗ 6.1: «заполнить состав», «загрузить сертификат»).
 * Реестр в коде, как лист проверок AP и лестница BD: заголовку нужны слова на двенадцати
 * языках, а строка из базы вышла бы на экран пустой. Заготовка только подставляет
 * заголовок — дальше его правят руками.
 */
export const TASK_PRESETS = [
  "ingredients",
  "certificate",
  "photos",
  "description",
  "attributes",
  "origin",
] as const;
export type TaskPreset = (typeof TASK_PRESETS)[number];

/** Какой блок чинит заготовка: кнопка стоит рядом с тем блоком, о котором речь. */
export const PRESET_BLOCK: Record<TaskPreset, ProductBlock> = {
  ingredients: "description",
  certificate: "documents",
  photos: "media",
  description: "description",
  attributes: "attributes",
  origin: "origin",
};
