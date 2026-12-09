"use server";

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { acceptInvite, hashToken, type InviteError } from "@/lib/claims/invite";
import { appendCaseEvent } from "@/lib/cases/journal";
import { logCompanyAction } from "@/lib/company-team/journal";
import { notifyPassportEvent } from "@/lib/products/notify";
import type { ClaimSubjectKind } from "@/lib/claims/domain-subject";

/**
 * Приём приглашения проекта (слайс CI).
 *
 * Охранников прав здесь нет и быть не может: приходит человек, у которого прав
 * ещё нет, — право даёт сама ссылка, отправленная на доказанный адрес
 * доказанного домена (то же, что у `staff-invite` и приглашения в команду).
 *
 * Исключение одно и оно про другое: паспорт товара достаётся **предприятию**
 * (слайс FC), поэтому у такого приглашения спрашивается, каким именно, и
 * членство в нём проверяется — предприятие называет сам человек.
 */

export type PeekResult =
  | {
      ok: true;
      subjectKind: ClaimSubjectKind;
      subjectName: string;
      domain: string;
      /** Куда ведёт объект после принятия. */
      manageHref: string;
      /** Паспорт товара: без предприятия его принять нельзя. */
      needsCompany: boolean;
    }
  | { ok: false; reason: InviteError };

export async function peekProjectInvite(token: string, locale: string): Promise<PeekResult> {
  const invite = await prisma.domainClaimInvite.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      subjectKind: true,
      subjectId: true,
      expiresAt: true,
      acceptedAt: true,
      revokedAt: true,
      claim: { select: { provedDomain: true } },
    },
  });
  if (invite === null) return { ok: false, reason: "invalid" };
  if (invite.revokedAt !== null) return { ok: false, reason: "revoked" };
  if (invite.acceptedAt !== null) return { ok: false, reason: "accepted" };
  if (invite.expiresAt.getTime() <= Date.now()) return { ok: false, reason: "expired" };

  if (invite.subjectKind === "COIN_CARD") {
    const card = await prisma.coinCard.findUnique({
      where: { id: invite.subjectId },
      select: { id: true, name: true, symbol: true },
    });
    if (card === null) return { ok: false, reason: "subject_gone" };
    return {
      ok: true,
      subjectKind: "COIN_CARD",
      subjectName: `${card.name} (${card.symbol})`,
      domain: invite.claim.provedDomain,
      manageHref: `/${locale}/cabinet/coins/${card.id}`,
      needsCompany: false,
    };
  }

  if (invite.subjectKind === "PRODUCT") {
    const product = await prisma.product.findFirst({
      where: { id: invite.subjectId, deletedAt: null },
      select: { id: true, name: true, slug: true, suspendedAt: true, mergedIntoId: true },
    });
    if (product === null || product.suspendedAt !== null || product.mergedIntoId !== null) {
      return { ok: false, reason: "subject_gone" };
    }
    return {
      ok: true,
      subjectKind: "PRODUCT",
      subjectName: product.name,
      domain: invite.claim.provedDomain,
      manageHref: `/${locale}/product/${product.slug}`,
      needsCompany: true,
    };
  }

  const row = await prisma.fintechCompany.findUnique({
    where: { id: invite.subjectId },
    select: { id: true, displayName: true },
  });
  if (row === null) return { ok: false, reason: "subject_gone" };
  return {
    ok: true,
    subjectKind: "FINTECH",
    subjectName: row.displayName,
    domain: invite.claim.provedDomain,
    manageHref: `/${locale}/business/fintech`,
    needsCompany: false,
  };
}

export async function acceptProjectInvite(input: {
  token: string;
  locale: string;
  /** Предприятие, которым человек принимает паспорт товара (слайс FC). */
  companyId?: string | null;
}): Promise<{ ok: true; href: string } | { ok: false; reason: string }> {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return { ok: false, reason: "unauth" };

  const res = await acceptInvite(prisma, input.token, userId, input.companyId ?? null);
  if (!res.ok) return { ok: false, reason: res.reason };

  // В журнале дела остаётся, что права действительно ушли: одобрение само по
  // себе ничего не передавало — передал переход по ссылке.
  const caseRow = await prisma.complianceCase.findUnique({
    where: { subjectType_subjectId: { subjectType: "DOMAIN_CLAIM", subjectId: res.claimId } },
    select: { id: true },
  });
  if (caseRow !== null) {
    await appendCaseEvent({
      caseId: caseRow.id,
      kind: "NOTE",
      actorId: userId,
      actorSide: "APPLICANT",
      payload: {
        note: `invite accepted: ${res.subjectKind} ${res.subjectId}${
          res.companyId ? ` → company ${res.companyId}` : ""
        }`,
      },
    });
  }

  if (res.subjectKind === "PRODUCT" && res.companyId !== null) {
    const product = await prisma.product.findUnique({
      where: { id: res.subjectId },
      select: { slug: true, name: true, createdByCompanyId: true },
    });
    const company = await prisma.company.findUnique({
      where: { id: res.companyId },
      select: { displayName: true },
    });
    await logCompanyAction({
      companyId: res.companyId,
      actorUserId: userId,
      action: "PRODUCT_OWNERSHIP_TAKEN",
      subject: product?.name ?? res.subjectName,
    });
    // Набравшему паспорт: его правки с этого дня идут хозяину предложениями
    // (правило BB), и узнать об этом он должен от нас, а не из отказа формы.
    if (product?.createdByCompanyId && product.createdByCompanyId !== res.companyId) {
      await notifyPassportEvent({
        kind: "owner_assigned",
        companyId: product.createdByCompanyId,
        productId: res.subjectId,
        productName: product.name,
        number: product.slug,
        actor: company?.displayName ?? null,
        excludeUserId: userId,
      });
    }
    return {
      ok: true,
      href: `/${input.locale}/cabinet/companies/${res.companyId}/products/${res.subjectId}`,
    };
  }

  return {
    ok: true,
    href:
      res.subjectKind === "COIN_CARD"
        ? `/${input.locale}/cabinet/coins/${res.subjectId}`
        : `/${input.locale}/business/fintech`,
  };
}
