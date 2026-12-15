/**
 * Картинки товара с ИИ: чистые правила (слайс GL).
 *
 * Отдельно от вызовов службы, потому что здесь вся защита — что мы берём источником,
 * что принимаем от чужой модели и во что это обходится. Платный вызов такое не
 * проверяет: он только тратит деньги (тот же приём, что у ИИ-проверки паспорта DQ и у
 * правки надиктованного GJ).
 */

/** Кадров в сутки на предприятие (решение владельца). Бесплатно; оплата в TRI — позже. */
export const IMAGE_PER_DAY = 10;
/** Потолок расхода на весь сайт за календарный месяц, доллары (решение владельца). */
export const IMAGE_MONTH_BUDGET_USD = 100;
/**
 * Кадр 1K по прайсу Google: 1120 выходных токенов × $30 за 1M. Размер просим явно,
 * чтобы цена не зависела от умолчания чужой службы, которое завтра станет 2K.
 */
export const IMAGE_PRICE_USD = 0.0336;
/** Оценка одного текстового шага (разбор задания или сверка): копейки, но считаем. */
export const IMAGE_TEXT_PRICE_USD = 0.0008;
/** Правок над результатом подряд (решение владельца: «до 5 шагов»). */
export const IMAGE_CHAIN_MAX = 5;
export const IMAGE_INSTRUCTION_MAX = 600;
/**
 * Повисшее задание. Веб перезапускается при каждой выкладке (сборка переключается двумя
 * `mv`, FT), и работа, шедшая в том процессе, не продолжится — а строка осталась бы в
 * `RUNNING` навсегда и держала бы слот суток молча.
 */
export const IMAGE_JOB_STUCK_MS = 10 * 60_000;
/** Сколько расхождений показываем: список на двадцать строк никто не читает. */
export const IMAGE_ISSUES_MAX = 6;

export type PlanAction = "edit" | "generate" | "refuse";
export type ImageVerdict = "intact" | "changed" | "unclear";

export type PlannedTask = {
  action: PlanAction;
  prompt: string;
  changesProduct: boolean;
  note: string | null;
};

/**
 * Наш ли это кадр **этого** предприятия.
 *
 * Вторая защита поверх первой: адрес источника берётся из базы, а не из запроса
 * (решение владельца «никаких путей от клиента»), но проверка имени стоит и здесь —
 * забытый вызов должен падать, а не брать чужой файл (правило BE). Имя придумываем мы:
 * 32 hex и расширение из белого списка; `svg` в него не входит — это исполняемая
 * разметка.
 */
export function isOwnCompanyPhoto(url: unknown, companyId: string): boolean {
  if (typeof url !== "string") return false;
  if (url.includes("..") || url.includes("%")) return false;
  const m = /^\/uploads\/products\/([A-Za-z0-9_-]+)\/([0-9a-f]{32})\.(png|jpg|webp)$/.exec(url);
  return Boolean(m && m[1] === companyId);
}

/** Имя файла черновика: та же схема, та же единственная защита пути склейки. */
export function isDraftName(name: unknown): name is string {
  return typeof name === "string" && /^[0-9a-f]{32}\.(png|jpg|webp)$/.test(name);
}

/** Длина цепочки: `depth` — сколько правок уже сделано над этим исходником. */
export function chainDepthOk(depth: number): boolean {
  return depth < IMAGE_CHAIN_MAX;
}

export type PriceKind = "reserve" | "refused" | "generate" | "edit";

/**
 * Расход задания. `reserve` пишется **до** вызова службы (решение владельца о подсчёте
 * в одной транзакции с записью) и считает худший случай — все три шага; по факту
 * созданная с нуля картинка дешевле на сверку, которой у неё нет (исходника нет вовсе —
 * правило BD: «не измеряли» и «сошлось» — разные ответы).
 */
export function priceOf(kind: PriceKind): number {
  switch (kind) {
    case "refused":
      return IMAGE_TEXT_PRICE_USD;
    case "generate":
      return IMAGE_PRICE_USD + IMAGE_TEXT_PRICE_USD;
    case "edit":
    case "reserve":
      return IMAGE_PRICE_USD + IMAGE_TEXT_PRICE_USD * 2;
  }
}

/**
 * Сорвалось ли задание. `NEEDS_CONFIRM` часы не судят: оно ждёт человека, а не службу,
 * и он даст подтверждение, когда прочтёт предупреждение.
 */
export function jobStuck(status: string, createdAt: Date, now = Date.now()): boolean {
  if (status !== "PENDING" && status !== "RUNNING") return false;
  return now - createdAt.getTime() > IMAGE_JOB_STUCK_MS;
}

/** Задание человека: пустое заданием не является, длинное — тоже (отказ вслух). */
export function parseInstruction(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.replace(/\s+/g, " ").trim();
  if (!s) return null;
  if (s.length > IMAGE_INSTRUCTION_MAX) return null;
  return s;
}

function stripFence(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/, "")
    .trim();
}

function note(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().slice(0, 600);
  return s.length ? s : null;
}

/**
 * Промпт написан по-английски, как мы и просили?
 *
 * Считаем **буквы**, а не знаки: промпт обязан быть английским, но надпись, которую
 * просят напечатать на упаковке, бывает любой — живой прогон 15.12.2026 получил
 * годный ответ `… label with the text 'Клубничное варенье' …` и отверг его как
 * нечитаемый. Поэтому правило мягче и по сути: латинских букв больше половины и они
 * вообще есть. Промпт целиком по-русски (модель не поняла подсказку) по-прежнему
 * отвергается — рисовать по нему значило бы платить за угадывание (правило AV).
 */
export function promptInEnglish(prompt: string): boolean {
  const latin = (prompt.match(/[A-Za-z]/g) ?? []).length;
  if (latin < 3) return false;
  const other = (prompt.match(/\p{L}/gu) ?? []).length - latin;
  return latin >= other;
}

/**
 * Разбор ответа шага «разобрать задание».
 *
 * `changesProduct` не булев — читаем как «нет»: «да» остановило бы работу и потребовало
 * бы подтверждения на ровном месте.
 */
export function parsePlan(raw: string): { ok: true; value: PlannedTask } | { ok: false; reason: string } {
  let data: unknown;
  try {
    data = JSON.parse(stripFence(raw));
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  if (!data || typeof data !== "object") return { ok: false, reason: "unreadable" };
  const o = data as Record<string, unknown>;
  const action = o.action;
  if (action !== "edit" && action !== "generate" && action !== "refuse") {
    return { ok: false, reason: "unreadable" };
  }
  const n = note(o.note);
  if (action === "refuse") {
    return { ok: true, value: { action, prompt: "", changesProduct: false, note: n } };
  }
  const prompt = typeof o.prompt === "string" ? o.prompt.trim() : "";
  if (!prompt || prompt.length > 2000) return { ok: false, reason: "unreadable" };
  if (!promptInEnglish(prompt)) return { ok: false, reason: "unreadable" };
  return {
    ok: true,
    value: { action, prompt, changesProduct: o.changesProduct === true, note: n },
  };
}

/**
 * Разбор ответа сверки. Незнакомый вердикт читается как «не разобрать», а не как
 * «сошлось»: выдать молчание модели за «товар тот же» значило бы обещать проверку,
 * которой не было.
 */
export function parseVerify(raw: string): { verdict: ImageVerdict; issues: string[] } {
  let data: unknown;
  try {
    data = JSON.parse(stripFence(raw));
  } catch {
    return { verdict: "unclear", issues: [] };
  }
  const o = (data ?? {}) as Record<string, unknown>;
  const v = o.verdict;
  const verdict: ImageVerdict = v === "intact" || v === "changed" || v === "unclear" ? v : "unclear";
  const issues: string[] = [];
  if (Array.isArray(o.issues)) {
    for (const row of o.issues) {
      if (typeof row !== "string") continue;
      const s = row.trim().slice(0, 200);
      if (s) issues.push(s);
      if (issues.length >= IMAGE_ISSUES_MAX) break;
    }
  }
  return { verdict, issues };
}
