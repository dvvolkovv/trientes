"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { boundElsewhere, createReferralLink, readLinkByCode, type CreateLinkReason } from "@/lib/referrals/store";
import { claimVerdict, type ClaimReason } from "@/lib/referrals/rules";

type Fail<R extends string> = { ok: false; reason: R };

async function viewer(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}

/**
 * Завести персональную ссылку на позицию (слайс GI, ТЗ: кнопка «Рекомендовать»).
 *
 * Продавца называет карточка — у товара бывает двадцать продавцов, и рекомендуют того,
 * чья цена на ней стоит. Ставку и само право на программу решает **сервер**: число из
 * браузера было бы обещанием, которого продавец не давал (приём FU).
 */
export async function createRecommendation(input: {
  productId: string;
  companyId: string;
}): Promise<{ ok: true; code: string; percent: number; expiresAt: string } | Fail<CreateLinkReason | "unauth">> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };
  const res = await createReferralLink({
    recommenderUserId: userId,
    productId: input.productId,
    companyId: input.companyId,
  });
  if (!res.ok) return { ok: false, reason: res.reason };
  revalidatePath("/[locale]/cabinet/referrals", "page");
  return {
    ok: true,
    code: res.link.code,
    percent: res.link.percent,
    expiresAt: res.link.expiresAt.toISOString(),
  };
}

/**
 * Закрепить ссылку за собой — это делает её же страница, уже с сеансом.
 *
 * «Первый, кто по ней зашёл (и при необходимости зарегистрировался), закрепляется за
 * ней» (ТЗ): гость видит карточку и кнопку входа с `?next=` на этот же адрес, а
 * закрепление происходит, когда он вернётся сюда уже вошедшим.
 */
export async function claimRecommendation(
  code: string,
): Promise<{ ok: true; slug: string; already: boolean } | Fail<ClaimReason | "unauth" | "not_found">> {
  const userId = await viewer();
  if (!userId) return { ok: false, reason: "unauth" };
  const link = await readLinkByCode(code);
  if (!link) return { ok: false, reason: "not_found" };

  const now = new Date();
  const verdict = claimVerdict({
    link: {
      recommenderUserId: link.recommenderUserId,
      claimedByUserId: link.claimedByUserId,
      expiresAt: link.expiresAt,
      claimedAt: link.claimedAt,
      purchasedAt: link.purchasedAt,
      holdUntil: link.holdUntil,
      cancelledAt: link.cancelledAt,
    },
    viewerId: userId,
    boundElsewhere: await boundElsewhere({
      userId,
      productId: link.productId,
      exceptId: link.id,
      now,
    }),
    now,
  });
  if (!verdict.ok) return { ok: false, reason: verdict.reason };
  if (!verdict.already) {
    // Гонку двух переходов снимает условный `updateMany` по `claimedByUserId: null`:
    // ссылка достаётся первому, а не последнему (приём приглашений фазы 10 и чека CK).
    const done = await prisma.referralLink.updateMany({
      where: { id: link.id, claimedByUserId: null },
      data: { claimedByUserId: userId, claimedAt: now },
    });
    if (done.count === 0) return { ok: false, reason: "already_taken" };
  }
  revalidatePath(`/[locale]/product/${link.product.slug}`, "page");
  return { ok: true, slug: link.product.slug, already: verdict.already };
}
