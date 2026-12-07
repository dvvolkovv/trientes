/**
 * Согласование блоков паспорта (ТЗ WPP 13.3), слайс EE — чистые правила, без Prisma.
 * Спека `docs/superpowers/specs/2026-12-07-wpp-block-approval-design.md`.
 *
 * Главное правило слайса: **очередь появляется назначением**. Нет живого согласующего у
 * блока — правка пишется сразу, как до слайса (решение BB «правка идёт без очереди,
 * иначе наполнение каталога умрёт» не отменяется, а дополняется).
 */
import { createHash } from "node:crypto";
import { BLOCK_FIELDS, type ProductBlock, blockOfField } from "@/lib/products/blocks";

/** Комментарий при возврате правки — тот же порог, что у причины отказа в очередях (AP). */
export const COMMENT_MIN = 3;
/** Шагов согласования на блок: сторож, а не норма. */
export const MAX_STEPS = 5;
/** Согласующих на паспорт — сторож (ТЗ разрешает несколько на блок и порядок). */
export const MAX_APPROVERS = 30;

export type ApproverRow = {
  userId: string;
  block: string;
  step: number;
  selfApprove: boolean;
  expiresAt: Date | null;
  revokedAt: Date | null;
};

/**
 * Живые полномочия: не отозваны и срок не вышел. Истёкший срок гасит их **сам**,
 * проверкой здесь, а не прогоном — прогон мог бы не состояться, и подпись прожила бы
 * лишний день (дословно разбор AS).
 */
export function activeApprovers(rows: readonly ApproverRow[], now: Date): ApproverRow[] {
  return rows.filter((r) => !r.revokedAt && (!r.expiresAt || r.expiresAt.getTime() > now.getTime()));
}

/** Блоки, у которых есть очередь согласования прямо сейчас. */
export function blocksUnderApproval(live: readonly ApproverRow[]): ProductBlock[] {
  const set = new Set(live.map((r) => r.block));
  return (Object.keys(BLOCK_FIELDS) as ProductBlock[]).filter((b) => set.has(b));
}

/** Шаги согласования блока по возрастанию, без повторов. */
export function stepsFor(live: readonly ApproverRow[], block: string): number[] {
  const steps = new Set(live.filter((r) => r.block === block).map((r) => r.step));
  return [...steps].sort((a, b) => a - b);
}

/** Следующий шаг после текущего; `null` — текущий последний, пора закреплять. */
export function nextStep(steps: readonly number[], current: number): number | null {
  const next = steps.find((s) => s > current);
  return next === undefined ? null : next;
}

/** Первый шаг очереди блока; `null` — очереди нет. */
export function firstStep(steps: readonly number[]): number | null {
  return steps.length > 0 ? steps[0] : null;
}

export type ChangeEntry = { field: string; before?: unknown; after: unknown };

/**
 * Одно сохранение расщепляется: поля блоков без очереди пишутся сразу, остальные ложатся
 * заявками — по одной на блок. Так устроено само ТЗ («порядок работы с блоком»), и так
 * правка названия не запирается из-за того, что под согласованием стоит описание.
 *
 * Поле вне всех блоков идёт в прямую запись: блока у него нет, значит и очереди нет
 * (`blocksOutside` такое поле уже отвергает у участника — здесь речь о стюарде).
 */
export function splitChanges(
  changes: readonly ChangeEntry[],
  under: readonly string[],
): { direct: ChangeEntry[]; queued: { block: ProductBlock; changes: ChangeEntry[] }[] } {
  const direct: ChangeEntry[] = [];
  const byBlock = new Map<ProductBlock, ChangeEntry[]>();
  for (const c of changes) {
    const block = blockOfField(c.field);
    if (!block || !under.includes(block)) {
      direct.push(c);
      continue;
    }
    const list = byBlock.get(block) ?? [];
    list.push(c);
    byBlock.set(block, list);
  }
  const queued = (Object.keys(BLOCK_FIELDS) as ProductBlock[])
    .filter((b) => byBlock.has(b))
    .map((b) => ({ block: b, changes: byBlock.get(b)! }));
  return { direct, queued };
}

export type DecideReason = "not_approver" | "wrong_step" | "self_approval" | "not_pending";

/**
 * Вправе ли этот человек решить заявку сейчас. Автор свою правку не решает — принцип
 * четырёх глаз; послабление возможно только явным разрешением администратора у самого
 * назначения (дословно ТЗ 13.3). Нет никого, кто вправе решить, — заявка ждёт, а экран
 * говорит это словами: администратор предприятия вправе назначить второго, в отличие от
 * AP, где второго сотрудника платформы не было вовсе.
 */
export function canDecide(
  live: readonly ApproverRow[],
  change: { block: string; step: number; status: string; userId: string },
  userId: string,
): { ok: true } | { ok: false; reason: DecideReason } {
  if (change.status !== "PENDING") return { ok: false, reason: "not_pending" };
  const mine = live.filter((r) => r.block === change.block && r.userId === userId);
  if (mine.length === 0) return { ok: false, reason: "not_approver" };
  const onStep = mine.find((r) => r.step === change.step);
  if (!onStep) return { ok: false, reason: "wrong_step" };
  if (change.userId === userId && !onStep.selfApprove) return { ok: false, reason: "self_approval" };
  return { ok: true };
}

/** Есть ли вообще живой человек, способный решить текущий шаг этой заявки. */
export function hasDecider(
  live: readonly ApproverRow[],
  change: { block: string; step: number; userId: string },
): boolean {
  return live.some(
    (r) => r.block === change.block && r.step === change.step && (r.userId !== change.userId || r.selfApprove),
  );
}

export function commentOk(raw: unknown): boolean {
  return typeof raw === "string" && raw.trim().length >= COMMENT_MIN;
}

export function parseStep(raw: unknown): number | null {
  const n = typeof raw === "number" ? raw : Number(String(raw ?? "").trim());
  if (!Number.isInteger(n) || n < 1 || n > MAX_STEPS) return null;
  return n;
}

/**
 * Каноническая запись значения: ключи объектов по алфавиту, `undefined` как `null`.
 * Хэш версии обязан не зависеть от порядка ключей, который Postgres отдаёт своим
 * (болезнь BB: сравнение свойств простым `JSON.stringify` писало «изменилось» при каждом
 * сохранении).
 */
export function canonicalJson(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (v === undefined || v === null) return null;
    if (Array.isArray(v)) return v.map(walk);
    if (v instanceof Date) return v.toISOString();
    if (typeof v === "object") {
      const src = v as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(src).sort()) out[key] = walk(src[key]);
      return out;
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

/** Снимок блока из текущего состояния паспорта — то, что закрепляет версия. */
export function blockSnapshot(product: Record<string, unknown>, block: ProductBlock): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of BLOCK_FIELDS[block]) out[field] = product[field] ?? null;
  return out;
}

/**
 * Хэш версии блока. Связан с предыдущим (`prevHash`) — цепочка внутри базы, по которой
 * видно, что историю не переписали. **В смарт-контракт он не пишется**: ни одной
 * транзакции проект не отправлял, и выдавать свой хэш за запись в сети нельзя (решение
 * DH «WPP-ID мы не выдумываем»).
 */
export function blockHash(input: {
  productId: string;
  block: string;
  version: number;
  prevHash: string | null;
  snapshot: Record<string, unknown>;
}): string {
  return createHash("sha256")
    .update(
      canonicalJson({
        productId: input.productId,
        block: input.block,
        version: input.version,
        prevHash: input.prevHash ?? null,
        snapshot: input.snapshot,
      }),
    )
    .digest("hex");
}

export type DecisionEntry = {
  step: number;
  userId: string;
  name: string;
  at: string;
  decision: "APPROVED" | "CHANGES_REQUESTED";
  comment: string | null;
};

/** Запись решения в неизменяемый след заявки. */
export function appendDecision(raw: unknown, entry: DecisionEntry): DecisionEntry[] {
  const list = Array.isArray(raw) ? (raw as DecisionEntry[]) : [];
  return [...list, entry];
}

export function parseDecisions(raw: unknown): DecisionEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: DecisionEntry[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    if (typeof r.step !== "number" || typeof r.at !== "string") continue;
    if (r.decision !== "APPROVED" && r.decision !== "CHANGES_REQUESTED") continue;
    out.push({
      step: r.step,
      userId: typeof r.userId === "string" ? r.userId : "",
      name: typeof r.name === "string" ? r.name : "",
      at: r.at,
      decision: r.decision,
      comment: typeof r.comment === "string" ? r.comment : null,
    });
  }
  return out;
}

/** Патч заявки из базы: тот же разбор, что у слепка правки материала в CC. */
export function parsePatch(raw: unknown): ChangeEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ChangeEntry[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    if (typeof r.field !== "string" || !blockOfField(r.field)) continue;
    out.push({ field: r.field, before: r.before ?? null, after: r.after ?? null });
  }
  return out;
}

/**
 * Подпись поля для экрана согласования — из того же набора, которым читается история
 * паспорта: второй список тех же слов разошёлся бы с первым (болезнь AU). У рубрики и её
 * стилей подпись одна: человеку это одно утверждение («рубрика»), а не два поля.
 * Граница — `tests/product-edit-labels.test.ts`.
 */
export function fieldLabelKey(field: string): string {
  if (field === "rubricId" || field === "rubricStyleIds") return "rubric";
  return field;
}
