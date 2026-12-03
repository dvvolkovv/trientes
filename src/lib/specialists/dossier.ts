/**
 * Закрытое досье специалиста — чистые правила (слайс DF, ТЗ § «Закрытое досье и
 * уровни доверия», уровень 2).
 *
 * Чистый модуль: его читают серверные действия, маршрут отдачи файла, оба экрана
 * и тест. Второй копии правил не заводим — в проекте это уже однажды расходилось
 * (список локалей, уборка AU).
 */

import { hasLink } from "@/lib/promos/rules";

/**
 * Виды бумаг. ТЗ называет «дипломы, сертификаты, допуски, документы»; страховка
 * ответственности стоит там же, в открытых вопросах, и наниматель спрашивает о
 * ней первым делом. Прочее живёт своей рубрикой словами (`other` + `kindCustom`)
 * — закрытый реестр для того, что мы понимаем кодом, свободное слово для
 * остального (приём отрасли BU и рубрики бумаг BV).
 */
export const DOSSIER_KINDS = [
  "diploma",
  "certificate",
  "license",
  "permit",
  "insurance",
  "other",
] as const;

export type DossierKind = (typeof DOSSIER_KINDS)[number];

export function isDossierKind(v: string | null | undefined): v is DossierKind {
  return !!v && (DOSSIER_KINDS as readonly string[]).includes(v);
}

/** Потолок: это досье, а не архив. */
export const DOSSIER_DOCS_MAX = 20;
export const DOSSIER_TITLE_MAX = 80;
export const DOSSIER_RUBRIC_MAX = 40;
export const DOSSIER_ISSUER_MAX = 80;
export const DOSSIER_NOTE_MAX = 400;
/** Файл — 8 МБ, как снимок заказа (DE): отдаёт его Node-процесс, а не nginx. */
export const DOSSIER_FILE_MAX_BYTES = 8 * 1024 * 1024;
/** Запросов в сутки на предприятие: больше — это обход решения человека. */
export const DOSSIER_REQUESTS_PER_DAY = 10;

/** Управляющие знаки: строки уходят на экран нанимателя. */
const CONTROL = /[\u0000-\u001f\u007f]/;

export type DossierDocInput = {
  kind?: unknown;
  kindCustom?: unknown;
  title?: unknown;
  issuer?: unknown;
  issuedOn?: unknown;
  expiresOn?: unknown;
  linkUrl?: unknown;
  /** Уже загруженный файл: его приписывает маршрут загрузки, форма только помнит факт. */
  hasFile?: unknown;
};

export type DossierDocValues = {
  kind: DossierKind;
  kindCustom: string | null;
  title: string | null;
  issuer: string | null;
  issuedOn: Date | null;
  expiresOn: Date | null;
  linkUrl: string | null;
};

export type DossierRefusal =
  | "kind_invalid"
  | "rubric_required"
  | "too_long"
  | "bad_chars"
  | "link_invalid"
  | "proof_required"
  | "date_invalid"
  | "dates_backwards";

export type DossierDocParse =
  | { ok: true; values: DossierDocValues }
  | { ok: false; reason: DossierRefusal };

function text(
  raw: unknown,
  max: number,
): { ok: true; value: string | null } | { ok: false; reason: DossierRefusal } {
  if (typeof raw !== "string") return { ok: true, value: null };
  const value = raw.trim().replace(/\s+/g, " ");
  if (value === "") return { ok: true, value: null };
  if (CONTROL.test(value)) return { ok: false, reason: "bad_chars" };
  if (value.length > max) return { ok: false, reason: "too_long" };
  return { ok: true, value };
}

/** День без часа: у диплома есть дата выдачи, а не минута. */
function day(raw: unknown): { ok: true; value: Date | null } | { ok: false; reason: "date_invalid" } {
  if (typeof raw !== "string" || raw.trim() === "") return { ok: true, value: null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) return { ok: false, reason: "date_invalid" };
  const value = new Date(`${raw.trim()}T00:00:00.000Z`);
  if (Number.isNaN(value.getTime())) return { ok: false, reason: "date_invalid" };
  return { ok: true, value };
}

/**
 * Адрес реестра — только http(s): это ссылка «проверьте сами», и `javascript:`
 * в ней была бы дырой (защита, уже стоящая у ссылок витрины и бумаг BV).
 */
function proofLink(
  raw: unknown,
): { ok: true; value: string | null } | { ok: false; reason: "link_invalid" } {
  if (typeof raw !== "string" || raw.trim() === "") return { ok: true, value: null };
  const value = raw.trim();
  if (value.length > 300) return { ok: false, reason: "link_invalid" };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: "link_invalid" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, reason: "link_invalid" };
  return { ok: true, value: url.toString() };
}

/**
 * Разбор бумаги. **Хотя бы одно доказательство обязательно** — наш файл или
 * адрес реестра (дословно правило BV): запись «у меня есть допуск» без того и
 * другого ничего не подтверждает, и место ей в рассказе о себе, а не в досье.
 */
export function parseDossierDoc(input: DossierDocInput): DossierDocParse {
  const kind = typeof input.kind === "string" ? input.kind : "";
  if (!isDossierKind(kind)) return { ok: false, reason: "kind_invalid" };

  const rubric = text(input.kindCustom, DOSSIER_RUBRIC_MAX);
  if (!rubric.ok) return { ok: false, reason: rubric.reason };
  // Своя рубрика обязательна только у `other`: иначе в досье стоит слово
  // «прочее», которое нанимателю не говорит ничего.
  if (kind === "other" && !rubric.value) return { ok: false, reason: "rubric_required" };

  const title = text(input.title, DOSSIER_TITLE_MAX);
  if (!title.ok) return { ok: false, reason: title.reason };
  const issuer = text(input.issuer, DOSSIER_ISSUER_MAX);
  if (!issuer.ok) return { ok: false, reason: issuer.reason };

  // Ссылку в названии и в выдавшем органе не принимаем: эти строки читает
  // наниматель с нашего экрана (правило BG).
  for (const value of [rubric.value, title.value, issuer.value]) {
    if (value && hasLink(value)) return { ok: false, reason: "link_invalid" };
  }

  const issuedOn = day(input.issuedOn);
  if (!issuedOn.ok) return { ok: false, reason: issuedOn.reason };
  const expiresOn = day(input.expiresOn);
  if (!expiresOn.ok) return { ok: false, reason: expiresOn.reason };
  if (issuedOn.value && expiresOn.value && expiresOn.value < issuedOn.value) {
    return { ok: false, reason: "dates_backwards" };
  }

  const link = proofLink(input.linkUrl);
  if (!link.ok) return { ok: false, reason: link.reason };
  if (!link.value && input.hasFile !== true) return { ok: false, reason: "proof_required" };

  return {
    ok: true,
    values: {
      kind,
      kindCustom: kind === "other" ? rubric.value : null,
      title: title.value,
      issuer: issuer.value,
      issuedOn: issuedOn.value,
      expiresOn: expiresOn.value,
      linkUrl: link.value,
    },
  };
}

/** Срок бумаги. `null` — срока нет вовсе, и это законно: диплом не истекает. */
export type DossierExpiry = "valid" | "soon" | "expired";

/** За сколько до конца говорим «истекает»: месяц — срок, за который успевают продлить. */
export const DOSSIER_EXPIRY_SOON_DAYS = 30;

export function expiryState(expiresOn: Date | null | undefined, now: Date): DossierExpiry | null {
  if (!expiresOn) return null;
  const ms = expiresOn.getTime() - now.getTime();
  if (ms < 0) return "expired";
  if (ms <= DOSSIER_EXPIRY_SOON_DAYS * 86_400_000) return "soon";
  return "valid";
}

export type AccessStatus = "REQUESTED" | "GRANTED" | "DENIED" | "REVOKED";
export type AccessScope = "ALL" | "SELECTED";

export type AccessRow = {
  status: AccessStatus;
  scope: AccessScope;
  blocked: boolean;
  /** Что открыто при частичном доступе. */
  documentIds: string[];
};

/**
 * Живой доступ — только `GRANTED`. Отказ и отзыв строку не удаляют: по журналу
 * должно читаться, кому и когда было открыто.
 */
export function accessLive(access: AccessRow | null | undefined): boolean {
  return access?.status === "GRANTED";
}

/**
 * Видна ли бумага предприятию. `ALL` открывает и те, что человек добавит позже —
 * он открыл досье целиком, значит и новую корочку. `SELECTED` — закреплённый
 * список: новый документ в частичный доступ **не попадает**, иначе «частично»
 * тихо расширялось бы без ведома человека.
 */
export function docVisibleTo(access: AccessRow | null | undefined, documentId: string): boolean {
  if (!access || !accessLive(access)) return false;
  if (access.scope === "ALL") return true;
  return access.documentIds.includes(documentId);
}

/** Сколько бумаг видно предприятию: экран списка показывает это числом. */
export function visibleDocIds(access: AccessRow | null | undefined, allIds: string[]): string[] {
  if (!access || !accessLive(access)) return [];
  if (access.scope === "ALL") return [...allIds];
  return allIds.filter((id) => access.documentIds.includes(id));
}

export type RequestRefusal =
  | "no_right"
  | "company_not_live"
  | "blocked"
  | "already_open"
  | "already_asked"
  | "no_dossier"
  | "self"
  | "daily_limit";

export type RequestGate = {
  /** Право `hiring: EDIT` — тот же кадровик, которому CH отдал приглашения в команду. */
  canHire: boolean;
  /** Предприятие прошло модерацию и не снято надзором. */
  companyLive: boolean;
  /** Запросов этого предприятия за сутки — считается **до** работы (приём BC). */
  requestsToday: number;
  /** В досье есть хотя бы одна бумага: иначе просить нечего. */
  dossierDocs: number;
  /** Человек просит сам себя. */
  self: boolean;
  access: AccessRow | null;
};

/**
 * Можно ли просить доступ. Порядок проверок — порядок их силы: нет права и
 * предприятие не живое старше всего, затем закрытая человеком дверь, затем
 * состояние прежнего запроса, и только потом суточный потолок.
 */
export function requestRefusal(gate: RequestGate): RequestRefusal | null {
  if (gate.self) return "self";
  if (!gate.canHire) return "no_right";
  if (!gate.companyLive) return "company_not_live";
  if (gate.access?.blocked) return "blocked";
  if (gate.access?.status === "GRANTED") return "already_open";
  if (gate.access?.status === "REQUESTED") return "already_asked";
  if (gate.dossierDocs === 0) return "no_dossier";
  if (gate.requestsToday >= DOSSIER_REQUESTS_PER_DAY) return "daily_limit";
  return null;
}

export function canRequest(gate: RequestGate): boolean {
  return requestRefusal(gate) === null;
}

/**
 * Видна ли нанимателю кнопка «Запросить доступ» на публичной карточке. Отдельно
 * от `canRequest`: кнопка нужна и тогда, когда просить нельзя из-за суточного
 * потолка (тогда она гаснет со словами — правило BG о погасшей кнопке), но её
 * нет вовсе, когда права нет, досье пусто или дверь закрыта: за ней нет ничего
 * (правило BI «обманка хуже отказа»).
 */
export function requestButtonVisible(gate: RequestGate): boolean {
  if (gate.self || !gate.canHire || !gate.companyLive) return false;
  if (gate.access?.blocked) return false;
  if (gate.dossierDocs === 0 && gate.access?.status !== "GRANTED") return false;
  return true;
}

export type Decision = "ALL" | "SELECTED" | "DENY" | "BLOCK";

export type DecisionParse =
  | { ok: true; status: AccessStatus; scope: AccessScope; blocked: boolean; documentIds: string[] }
  | { ok: false; reason: "decision_invalid" | "documents_required" | "unknown_document" };

/**
 * Решение человека: открыть целиком, открыть выбранные, отказать, отказать и
 * закрыть дверь. Частичный доступ без единой бумаги — это отказ другими
 * словами, и мы отвергаем его вслух: нажавший «открыть выбранные» и забывший
 * выбрать должен узнать об этом, а не думать, что открыл.
 */
export function parseDecision(
  decision: string,
  documentIds: unknown,
  ownDocIds: string[],
): DecisionParse {
  if (decision === "DENY" || decision === "BLOCK") {
    return { ok: true, status: "DENIED", scope: "ALL", blocked: decision === "BLOCK", documentIds: [] };
  }
  if (decision === "ALL") {
    return { ok: true, status: "GRANTED", scope: "ALL", blocked: false, documentIds: [] };
  }
  if (decision !== "SELECTED") return { ok: false, reason: "decision_invalid" };
  const ids = Array.isArray(documentIds) ? documentIds.filter((v): v is string => typeof v === "string") : [];
  if (ids.length === 0) return { ok: false, reason: "documents_required" };
  const own = new Set(ownDocIds);
  for (const id of ids) if (!own.has(id)) return { ok: false, reason: "unknown_document" };
  return { ok: true, status: "GRANTED", scope: "SELECTED", blocked: false, documentIds: [...new Set(ids)] };
}

/** Огрубление журнала просмотров: повтор внутри часа обновляет строку. */
export const DOSSIER_VIEW_WINDOW_MS = 60 * 60 * 1000;

export function viewIsFresh(lastAt: Date, now: Date): boolean {
  return now.getTime() - lastAt.getTime() < DOSSIER_VIEW_WINDOW_MS;
}
