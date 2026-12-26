import type { CaseSubjectType } from "@prisma/client";
import { approveCoinCard, rejectCoinCard } from "@/app/actions/admin-coin-cards";
import { approveCompany, rejectCompany } from "@/app/actions/admin-company";
import { approveCompanyRevision, rejectCompanyRevision } from "@/app/actions/admin-company-revision";
import { approveAd, rejectAd } from "@/app/actions/admin-company-ads";
import { approvePoint, rejectPoint } from "@/app/actions/admin-points";
import { approveExchange, rejectExchange } from "@/app/actions/admin-exchange";
import { approveFintech, rejectFintech } from "@/app/actions/admin-fintech";
import { approveRequest, rejectRequest } from "@/app/actions/admin-requests";
import { approveKyb, rejectKyb } from "@/app/actions/kyb";
import { clearPointReview, suspendPoint } from "@/app/actions/point-supervision";
import { approveDomainClaim, rejectDomainClaim } from "@/app/actions/domain-claims";
import { approveMediaClaim, rejectMediaClaimCase } from "@/app/actions/media-claims";
import { settleSupportTicket } from "@/app/actions/support-decision";
import { decideReturnDispute } from "@/app/actions/return-disputes";
import { decideAmlSignal } from "@/app/actions/aml-decision";
import { decidePayout } from "@/app/actions/payout-decision";
import {
  approveProductClaim,
  rejectProductClaim,
  suspendProduct,
  unsuspendProduct,
} from "@/app/actions/product-supervision";

/**
 * Применение решения дела к самому объекту заявки.
 *
 * Статус объекта (`CoinCard.status`, `Company.status`…) остаётся источником
 * правды для публикации — дело ведёт процесс, а не заменяет его. Поэтому здесь
 * зовутся те же проверенные экшены, которыми раньше пользовались старые экраны
 * очередей, а не переписанная копия их логики: расхождение двух реализаций
 * одного решения вылезло бы через месяц.
 */

export type ApplyResult = { ok: true } | { ok: false; reason: string };

function normalize(res: { ok: boolean; reason?: string }): ApplyResult {
  return res.ok ? { ok: true } : { ok: false, reason: res.reason ?? "failed" };
}

export async function applyDecision(input: {
  subjectType: CaseSubjectType;
  subjectId: string;
  decision: "APPROVED" | "REJECTED";
  reason: string;
  /** Отказ без письма заявителю — закрытие спама пачкой (`src/lib/cases/spam.ts`). */
  silent?: boolean;
}): Promise<ApplyResult> {
  const { subjectId, decision, reason } = input;
  const approve = decision === "APPROVED";
  const silent = input.silent === true;

  switch (input.subjectType) {
    // Письмо с домена: одобрение рассылает приглашения на выбранные объекты, а
    // не правит объект — передавать права некому, пока по ссылке не пришёл
    // человек (слайс CI).
    case "DOMAIN_CLAIM":
      return normalize(
        approve
          ? await approveDomainClaim(subjectId)
          : await rejectDomainClaim(subjectId, reason),
      );
    case "COIN_CARD":
      return normalize(approve ? await approveCoinCard(subjectId) : await rejectCoinCard(subjectId, reason));
    case "COMPANY":
      return normalize(
        approve
          ? await approveCompany({ companyId: subjectId })
          : await rejectCompany({ companyId: subjectId, rejectionReason: reason, silent }),
      );
    case "COMPANY_REVISION":
      // Объект дела — правка, а не предприятие: «одобрено» значит «применить
      // изменения к карточке», «отклонено» — правка отвергнута, предприятие не
      // тронуто и остаётся на витрине в прежнем виде.
      return normalize(
        approve
          ? await approveCompanyRevision({ revisionId: subjectId })
          : await rejectCompanyRevision({ revisionId: subjectId, reason, silent }),
      );
    case "KYB":
      return normalize(
        approve ? await approveKyb({ companyId: subjectId }) : await rejectKyb({ companyId: subjectId, reason }),
      );
    case "POINT":
      return normalize(
        approve
          ? await approvePoint({ pointId: subjectId })
          : await rejectPoint({ pointId: subjectId, rejectReason: reason, silent }),
      );
    case "EXCHANGE":
      return normalize(
        approve
          ? await approveExchange({ exchangeId: subjectId })
          : await rejectExchange({ exchangeId: subjectId, rejectionReason: reason, silent }),
      );
    case "FINTECH":
      return normalize(
        approve
          ? await approveFintech({ id: subjectId })
          : await rejectFintech({ id: subjectId, rejectionReason: reason, silent }),
      );
    case "COIN_REQUEST":
      return normalize(
        approve
          ? await approveRequest({ requestId: subjectId })
          : await rejectRequest({ requestId: subjectId, rejectReason: reason, silent }),
      );
    case "POINT_REPORT":
      // «Одобрено» по делу жалобы значит «жалоба подтверждена»: точка уходит с
      // карты. «Отклонено» — жалоба не подтвердилась, точка возвращается.
      // Подписи кнопок на экране свои (`admin.case.decision.pointReport.*`),
      // иначе это читалось бы как «одобрить точку».
      return normalize(
        approve
          ? await suspendPoint({ pointId: subjectId, reason })
          : await clearPointReview({ pointId: subjectId }),
      );
    case "PRODUCT_CLAIM":
      // Объект дела — сама заявка: у паспорта может быть несколько заявок во времени,
      // и дело принадлежит заявке, а не паспорту (иначе второй заявке некуда лечь).
      return normalize(
        approve
          ? await approveProductClaim({ claimId: subjectId })
          : await rejectProductClaim({ claimId: subjectId, reason, silent }),
      );
    case "COMPANY_AD":
      // Объект дела — сам материал. «Одобрено» значит «выпустить в карусель», а у
      // ждущей правки опубликованного — «применить правку»; «отклонено» у правки
      // оставляет в карусели прежний, уже одобренный материал.
      return normalize(
        approve ? await approveAd({ adId: subjectId }) : await rejectAd({ adId: subjectId, reason, silent }),
      );
    case "MEDIA_CLAIM":
      // «Одобрено» значит «жалоба правообладателя подтверждена»: материал остаётся
      // скрытым, а файл — в карантине (стирать нельзя, решение бывает оспорено).
      // «Отклонено» — ссылки и файл возвращаются на место.
      return normalize(
        approve
          ? await approveMediaClaim(subjectId, reason)
          : await rejectMediaClaimCase(subjectId, reason),
      );
    case "SUPPORT":
      // У обращения нет «одобрения»: оно либо решено, либо закрыто без решения.
      // Слова кнопок свои (`admin.case.decision.support.*`) — «одобрить» тут
      // читалось бы как решение по заявке (прецедент AQ).
      return normalize(
        await settleSupportTicket({ ticketId: subjectId, resolved: approve, reason }),
      );
    case "RETURN_DISPUTE":
      // «Одобрено» значит «возврат подтверждён»: чек продавца отменяется той же дверью,
      // что в кассе (правило BI). «Отклонено» — отказ продавца оставлен в силе. Слова
      // кнопок свои (`admin.case.decision.dispute.*`): «одобрить» тут читалось бы как
      // «одобрить продажу» (прецедент AQ).
      return normalize(await decideReturnDispute(subjectId, approve, reason));
    case "AML_SIGNAL":
      // «Одобрено» значит «риск подтверждён», «отклонено» — «риска нет». Ни то, ни другое
      // ничего не блокирует само: снимает предприятие человек на экране надзора (AR).
      return normalize(await decideAmlSignal(subjectId, approve, reason));
    case "PAYOUT_CHANGE":
      // «Одобрено» значит «новый кошелёк подключён»; до этого деньги шли на прежний.
      return normalize(await decidePayout(subjectId, approve, reason));
    case "PRODUCT_REPORT":
      // «Одобрено» значит «жалоба подтверждена»: паспорт уходит из каталога.
      // «Отклонено» — жалоба не подтвердилась, паспорт возвращается.
      return normalize(
        approve
          ? await suspendProduct({ productId: subjectId, reason })
          : await unsuspendProduct({ productId: subjectId }),
      );
  }
}

/**
 * Объект уже решён вне дела (или исчез) — дело должно уйти из очереди, а не
 * висеть в ней вечно. Такое возможно у дел посева: их объекты решались на
 * старых экранах ещё до того, как дело появилось.
 */
export function isAlreadySettled(reason: string): boolean {
  return reason === "not_pending" || reason === "not_found" || reason === "already_verified";
}
