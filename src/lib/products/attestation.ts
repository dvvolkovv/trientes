/**
 * Подтверждения экспертов и уровень L4 (ТЗ WPP 5 «Подтверждения», 6 «Эксперт /
 * верификатор», 8 `attest`), слайс FD — чистые правила, без Prisma.
 * Спека `docs/superpowers/specs/2026-12-09-wpp-expert-attestations-design.md`.
 *
 * До слайса четвёртая ступень была нарисована на экране и недостижима по построению:
 * `level.ts` носил оговорку «L4 недостижим честно», а `level-input.ts` — строку
 * `attestations: 0`. Блока «Подтверждения» из таблицы раздела 5 не существовало ни одной
 * колонкой.
 *
 * **Экспертом предприятие становится решением платформы, а не прохождением KYB.** KYB
 * означает «лицо проверено», а лаборатория, сертификационный орган и ассоциация — это
 * утверждение о роде организации, которое подтверждаем мы (тот же разбор, которым FC
 * отдал решение о правах на бренд модератору). Дай право подписи всякому с KYB — и бейдж
 * «Проверено экспертом» перестанет что-либо значить в первый же день.
 */
import { createHash } from "node:crypto";
import { canonicalJson } from "@/lib/products/approval";
import { normalizeRequisite } from "@/lib/company-requisites";
import { safeHttpUrl } from "@/lib/safe-url";
import type { ProductBlock } from "@/lib/products/blocks";

export const EXPERT_KINDS = ["LAB", "CERTIFIER", "ASSOCIATION"] as const;
export type ExpertKindKey = (typeof EXPERT_KINDS)[number];

export function isExpertKind(raw: unknown): raw is ExpertKindKey {
  return typeof raw === "string" && (EXPERT_KINDS as readonly string[]).includes(raw);
}

/** Сторожа, а не нормы. */
export const MAX_SCOPE = 500;
export const MAX_NOTE = 1000;
export const MAX_LIVE_PER_PRODUCT = 20;
export const DAILY_REQUESTS = 10;
/** Порог причины в проекте — три знака: «нет» без причины через год не значит ничего. */
export const MIN_REASON = 3;

export function reasonOk(raw: unknown): boolean {
  return typeof raw === "string" && raw.trim().length >= MIN_REASON;
}

export type ExpertCompany = {
  expertKind: string | null;
  kybStatus: string;
  status: string;
  suspendedAt: Date | null;
  deletedAt: Date | null;
};

/**
 * Экспертом считается предприятие, у которого разом: выдан признак, пройден KYB, одобрен
 * листинг и нет надзорного снятия. Отозвали KYB или сняли предприятие с витрины —
 * подписи гаснут **проверкой при чтении**, а не прогоном: прогон мог бы не состояться, и
 * подпись прожила бы лишний день (дословно приём AS об истёкшем праве).
 */
export function isExpertCompany(c: ExpertCompany | null | undefined): boolean {
  if (!c) return false;
  if (!isExpertKind(c.expertKind)) return false;
  if (c.kybStatus !== "APPROVED") return false;
  if (c.status !== "APPROVED") return false;
  return !c.suspendedAt && !c.deletedAt;
}

export type ConflictReason = "self_steward" | "self_seller" | "self_member";

/**
 * Подпись самому себе подписью не является (приём `src/lib/authz/conflict.ts` в AS):
 * эксперт не подтверждает паспорт, которым распоряжается он сам, который он правит
 * участником (ED) или который он же продаёт.
 */
export function attestationConflict(input: {
  expertCompanyId: string;
  stewardCompanyId: string | null;
  ownerCompanyId: string | null;
  createdByCompanyId: string | null;
  hasOffer: boolean;
  isMember: boolean;
}): ConflictReason | null {
  const { expertCompanyId } = input;
  if (
    expertCompanyId === input.stewardCompanyId ||
    expertCompanyId === input.ownerCompanyId ||
    expertCompanyId === input.createdByCompanyId
  ) {
    return "self_steward";
  }
  if (input.hasOffer) return "self_seller";
  if (input.isMember) return "self_member";
  return null;
}

/**
 * Хэш проверенного вида блока. Своей строки `ProductBlockVersion` подтверждение не
 * заводит: версии EE принадлежат очереди согласования и есть лишь у блоков под ней, а
 * подтверждение отвечает на другой вопрос — «что именно проверили», без номера версии и
 * без `prevHash`. Запись каноническая (`canonicalJson`), иначе порядок ключей, который
 * Postgres отдаёт своим, ломал бы сравнение (болезнь BB).
 */
export function attestationHash(input: {
  productId: string;
  block: string;
  snapshot: Record<string, unknown>;
}): string {
  return createHash("sha256")
    .update(canonicalJson({ productId: input.productId, block: input.block, snapshot: input.snapshot }))
    .digest("hex");
}

export type AttestationState =
  | "requested"
  | "declined"
  | "revoked"
  /** Признак эксперта снят платформой: подпись больше ничем не подкреплена. */
  | "unverified"
  | "expired"
  | "stale"
  | "live";

export type AttestationRow = {
  status: string;
  snapshotHash: string | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
};

/**
 * Старшинство: отозвано → отклонено → ждёт → **признак снят** → истекло → устарело →
 * живо. Истечение старше устаревания (бумаги, которой больше нет, не нужно пояснять, что
 * паспорт с тех пор правили), а снятый признак старше обоих: там исчезло само основание
 * подписи, а не её срок.
 *
 * `currentHash` — хэш блока **сейчас**. Разошёлся с записанным, значит стюард правил блок
 * после подписи, и подтверждение устарело: это дословно приём `audioTextHash` в BZ/DL.
 *
 * `expertActive` — жив ли признак эксперта у подписавшего (`isExpertCompany`). Спрашивается
 * **при чтении**, а не прогоном: прогон мог бы не состояться, и подпись прожила бы лишний
 * день (приём AS). Живой прогон FD поймал, что без этого снятый признак подписи не гасил.
 */
export function attestationState(
  row: AttestationRow,
  currentHash: string | null,
  now: Date,
  expertActive = true,
): AttestationState {
  if (row.revokedAt) return "revoked";
  if (row.status === "DECLINED") return "declined";
  if (row.status !== "ISSUED") return "requested";
  if (!expertActive) return "unverified";
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) return "expired";
  if (currentHash && row.snapshotHash && currentHash !== row.snapshotHash) return "stale";
  return "live";
}

/** Живое подтверждение — то, которое сейчас утверждает эксперт. Оно же даёт L4. */
export function isLiveState(state: AttestationState): boolean {
  return state === "live";
}

/**
 * Покупателю показывается живое и истёкшее с пометкой, а также устаревшее: «лаборатория
 * проверяла прежний вид паспорта» честнее молчания (правило BN). Отозванное не
 * показывается: это больше не утверждение эксперта. **Подпись со снятым признаком —
 * тоже:** мы сами отозвали доверие к подписавшему, и держать её на витрине значило бы
 * оставить покупателю ту уверенность, которую мы только что сняли.
 */
export function isPublicState(state: AttestationState): boolean {
  return state === "live" || state === "expired" || state === "stale";
}

export type IssueInput = {
  scope: string | null;
  docNumber: string | null;
  docUrl: string | null;
  expiresAt: Date | null;
};

export type IssueReason =
  | "scope_too_long"
  | "doc_required"
  | "doc_number_invalid"
  | "doc_url_invalid"
  | "expires_invalid"
  | "expires_past";

/**
 * Разбор подписи эксперта. **Хотя бы одно из двух обязательно** — номер заключения или
 * адрес его публикации: «мы проверили» без ссылки на бумагу неопровержимо. Формат номера
 * не проверяем, он национален (разборы BV о реквизитах и FC о номере знака); адрес
 * разбирается парсером адресов и только `https` (правило CP: регулярка «начинается на»
 * читает `https://lab.example@evil.example/` как свой адрес).
 */
export function parseIssue(raw: {
  scope?: unknown;
  docNumber?: unknown;
  docUrl?: unknown;
  expiresAt?: unknown;
}): { ok: true; value: IssueInput } | { ok: false; reason: IssueReason } {
  const scope = String(raw.scope ?? "").trim();
  if (scope.length > MAX_SCOPE) return { ok: false, reason: "scope_too_long" };

  const num = normalizeRequisite(typeof raw.docNumber === "string" ? raw.docNumber : null);
  if (!num.ok) return { ok: false, reason: "doc_number_invalid" };

  const urlRaw = String(raw.docUrl ?? "").trim();
  let docUrl: string | null = null;
  if (urlRaw !== "") {
    if (!safeHttpUrl(urlRaw) || urlRaw.length > 500 || !/^https:\/\//i.test(urlRaw)) {
      return { ok: false, reason: "doc_url_invalid" };
    }
    docUrl = urlRaw;
  }
  if (!num.value && !docUrl) return { ok: false, reason: "doc_required" };

  const expRaw = String(raw.expiresAt ?? "").trim();
  let expiresAt: Date | null = null;
  if (expRaw !== "") {
    const d = new Date(`${expRaw}T23:59:59.999Z`);
    if (Number.isNaN(d.getTime())) return { ok: false, reason: "expires_invalid" };
    if (d.getTime() <= Date.now()) return { ok: false, reason: "expires_past" };
    expiresAt = d;
  }

  return { ok: true, value: { scope: scope === "" ? null : scope, docNumber: num.value, docUrl, expiresAt } };
}

export type ExpertGrantInput = { kind: ExpertKindKey; scope: string | null; note: string | null };

export type GrantReason = "kind_invalid" | "scope_too_long" | "note_too_long";

export function parseExpertGrant(raw: {
  kind?: unknown;
  scope?: unknown;
  note?: unknown;
}): { ok: true; value: ExpertGrantInput } | { ok: false; reason: GrantReason } {
  if (!isExpertKind(raw.kind)) return { ok: false, reason: "kind_invalid" };
  const scope = String(raw.scope ?? "").trim();
  if (scope.length > MAX_SCOPE) return { ok: false, reason: "scope_too_long" };
  const note = String(raw.note ?? "").trim();
  if (note.length > MAX_NOTE) return { ok: false, reason: "note_too_long" };
  return { ok: true, value: { kind: raw.kind, scope: scope === "" ? null : scope, note: note === "" ? null : note } };
}

/**
 * Блоки, по которым эксперту есть что подтверждать. Все пять: эксперт сам отвечает за то,
 * что подписывает, и своей иерархии («подпись на медиа не считается») мы не вводим —
 * карточка называет проверенный блок, и «проверено: Медиа» видно глазом.
 */
export function attestableBlocks(blocks: readonly ProductBlock[]): readonly ProductBlock[] {
  return blocks;
}
