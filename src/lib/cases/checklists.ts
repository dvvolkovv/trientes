import type { CaseCheckState, CaseSubjectType } from "@prisma/client";

export type { CaseCheckState };

export type CheckDef = {
  /** Ключ пункта. Подпись — `admin.case.checks.<key>` в messages. */
  key: string;
  /** Обязательный пункт нельзя оставить без ответа перед одобрением. */
  required: boolean;
};

/**
 * Листы проверок по типу заявки. Список живёт в коде, а не строками в базе:
 * заведи строки при открытии дела — и список замрёт на том виде, в каком был в
 * день подачи, а новый пункт не появится у уже открытых дел.
 *
 * Ключи нарочно переиспользуются между типами (websiteLive, sanctionsScreened,
 * noMisleadingClaims): одна подпись на один вопрос, а не семь переводов одного
 * и того же.
 */
export const CHECKLISTS: Record<CaseSubjectType, CheckDef[]> = {
  // Письмо с домена: доказательство читает код, но представляет ли отправитель
  // проект — вопрос к человеку, и он обязателен. Подпись домена без этого
  // вопроса означала бы, что карточку получает любой, у кого есть ящик на
  // домене.
  DOMAIN_CLAIM: [
    { key: "domainProofReadable", required: true },
    { key: "senderRepresentsProject", required: true },
    { key: "targetsMatchDomain", required: true },
    { key: "noMisleadingClaims", required: false },
    { key: "websiteLive", required: false },
  ],
  // Паспорт товара мира: заявка производителя — про право на бренд, жалоба — про то,
  // сходится ли написанное с источником. Ключи общие с другими листами там, где вопрос
  // тот же (documentsLegible, sanctionsScreened).
  PRODUCT_CLAIM: [
    { key: "brandRightProven", required: true },
    { key: "legalNameMatchesRegistry", required: true },
    { key: "documentsLegible", required: true },
    { key: "sanctionsScreened", required: true },
    { key: "websiteLive", required: false },
  ],
  // Права на медиа: материал уже скрыт, и вопрос у проверяющего один — довод о правах.
  // Ответ автора необязателен: он мог промолчать, и молчание решения не держит.
  MEDIA_CLAIM: [
    { key: "claimantIdentified", required: true },
    { key: "rightsEvidence", required: true },
    { key: "materialMatchesClaim", required: true },
    { key: "uploaderAnswered", required: false },
    { key: "noAbuseSigns", required: false },
  ],
  PRODUCT_REPORT: [
    { key: "reportReproduced", required: true },
    { key: "passportMatchesSource", required: true },
    { key: "noMisleadingClaims", required: false },
  ],
  COMPANY: [
    { key: "legalNameMatchesRegistry", required: true },
    { key: "addressPlausible", required: true },
    { key: "websiteLive", required: true },
    { key: "sanctionsScreened", required: true },
    { key: "contactReachable", required: false },
  ],
  KYB: [
    { key: "registrationCert", required: true },
    { key: "documentsLegible", required: true },
    { key: "signatoryIdentified", required: true },
    { key: "sanctionsScreened", required: true },
    { key: "taxCert", required: false },
    { key: "uboDisclosed", required: false },
  ],
  POINT: [
    { key: "coordsOnSite", required: true },
    { key: "addressMatchesCoords", required: true },
    { key: "acceptsCryptoEvidence", required: true },
    { key: "photoRelevant", required: false },
  ],
  COIN_CARD: [
    { key: "contractsVerified", required: true },
    { key: "linksLive", required: true },
    { key: "noMisleadingClaims", required: true },
    { key: "supplyPlausible", required: false },
    { key: "teamDisclosed", required: false },
  ],
  COIN_REQUEST: [
    { key: "coinExists", required: true },
    { key: "coingeckoIdMatches", required: true },
    { key: "notDuplicate", required: true },
  ],
  EXCHANGE: [
    { key: "websiteLive", required: true },
    { key: "legalEntityStated", required: true },
    { key: "noMisleadingClaims", required: true },
    { key: "contactReachable", required: false },
  ],
  FINTECH: [
    { key: "websiteLive", required: true },
    { key: "servicesMatchSite", required: true },
    { key: "noMisleadingClaims", required: true },
    { key: "availabilityPlausible", required: false },
  ],
  // Правка карточки залистованного предприятия. Сверка реестра необязательна: она
  // нужна только когда менялось юридическое имя, а правка телефона её не требует —
  // механически обязательный пункт заставил бы отвечать «не применимо» каждый раз.
  COMPANY_REVISION: [
    { key: "changeExplained", required: true },
    { key: "noMisleadingClaims", required: true },
    { key: "legalNameMatchesRegistry", required: false },
    { key: "documentsLegible", required: false },
  ],
  // Рекламный материал (слайс CC). Обязательны три вопроса, на которые отвечаем
  // мы, а не продавец: его ли это кадр, не обещает ли текст лишнего и можно ли
  // такое показывать вообще. Ключ `noMisleadingClaims` общий с прежними листами:
  // вопрос тот же (правило AP).
  COMPANY_AD: [
    { key: "mediaRightsOk", required: true },
    { key: "noMisleadingClaims", required: true },
    { key: "contentAllowed", required: true },
    { key: "adPlacePlausible", required: false },
    { key: "promoTermsClear", required: false },
    { key: "documentsLegible", required: false },
  ],
  POINT_REPORT: [
    { key: "reportsIndependent", required: true },
    { key: "ownerAsked", required: true },
    { key: "pointStillListed", required: false },
  ],
  // Обращение в поддержку: один пункт, и он обязателен. Поначалу он был
  // необязательным («ответ виден в нитке, галочка ничего не охраняет»), но граница
  // листов проверок это отвергла, и она права: закрыть обращение, не ответив, — ровно
  // то, против чего стоит правило AP. «Проблема» с примечанием остаётся законным
  // ответом («ответить не смогли, причина такая»), то есть пункт не учит врать.
  SUPPORT: [{ key: "answeredOnPoint", required: true }],
  // Спор о возврате (слайс HN): посредник обязан прочесть правила той покупки, сверить
  // срок и посмотреть доказательства. Пункт про ответ продавца не обязателен — продавец
  // мог промолчать, и молчание решения не держит (приём GY).
  RETURN_DISPUTE: [
    { key: "termsRead", required: true },
    { key: "windowChecked", required: true },
    { key: "evidenceSeen", required: true },
    { key: "sellerAnswerRead", required: false },
  ],
  // Сигнал AML (слайс IV): проверяющий обязан прочесть числа сигнала и посмотреть само
  // предприятие (KYB, возраст, род занятий) — без этого «риска нет» и «риск» одинаково
  // пусты. Связь с владельцем не обязательна: спрашивать его бывает рано.
  AML_SIGNAL: [
    { key: "signalFactsRead", required: true },
    { key: "companyContextChecked", required: true },
    { key: "ownerContacted", required: false },
  ],
  // Смена кошелька (слайс IZ): проверяющий обязан связаться с владельцем по каналу, который
  // не менялся (номер из KYB, прежняя почта), и убедиться, что новый магазин — того же
  // лица. Санкционный список — по адресу нового магазина, если он известен.
  PAYOUT_CHANGE: [
    { key: "ownerReached", required: true },
    { key: "sameOwner", required: true },
    { key: "sanctionsScreened", required: false },
  ],
};

export function checklistFor(subjectType: CaseSubjectType): CheckDef[] {
  return CHECKLISTS[subjectType] ?? [];
}

/** Состояния, которые считаются ответом по пункту. TODO — ответа нет. */
export const ANSWERED: CaseCheckState[] = ["OK", "FAIL", "NA"];

/** Примечание обязательно там, где ответ сам по себе ничего не объясняет. */
export function noteRequired(state: CaseCheckState): boolean {
  return state === "FAIL" || state === "NA";
}

export type ChecklistProgress = {
  total: number;
  required: number;
  answered: number;
  requiredAnswered: number;
  /** Сколько обязательных пунктов ждёт ответа — это и есть препятствие. */
  requiredPending: number;
  failed: number;
};

export function checklistProgress(
  subjectType: CaseSubjectType,
  rows: { key: string; state: CaseCheckState }[],
): ChecklistProgress {
  const defs = checklistFor(subjectType);
  const byKey = new Map(rows.map((r) => [r.key, r.state]));
  let answered = 0;
  let requiredAnswered = 0;
  let failed = 0;
  for (const def of defs) {
    const state = byKey.get(def.key) ?? "TODO";
    if (ANSWERED.includes(state)) {
      answered += 1;
      if (def.required) requiredAnswered += 1;
    }
    if (state === "FAIL") failed += 1;
  }
  const required = defs.filter((d) => d.required).length;
  return {
    total: defs.length,
    required,
    answered,
    requiredAnswered,
    requiredPending: required - requiredAnswered,
    failed,
  };
}
