"use server";

/**
 * Жизненный цикл паспорта и отзыв партии (ТЗ WPP 12.3), слайс DV. Спека
 * `docs/superpowers/specs/2026-12-06-wpp-lifecycle-recall-design.md`.
 *
 * Объявляет **хозяин** паспорта или модератор платформы (`lifecycleActor`): бесхозный
 * паспорт правит любое залистованное предприятие (решение BB), и дать любому из них
 * погасить предложения всех остальных значит вручить оружие против конкурента.
 */
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { hasQueueAccess } from "@/lib/authz/guard";
import { logAdminAction } from "@/lib/admin/audit";
import { logCompanyAction } from "@/lib/company-team/journal";
import { emitRecallEvents } from "@/lib/automation/recall-emit";
import {
  NOTE_MAX,
  REASON_MIN,
  canDeclareRecall,
  canSellerClearHold,
  checkReplacement,
  lifecycleActor,
  parseRecall,
} from "@/lib/products/lifecycle";
import {
  notifyBuyersAboutRecall,
  notifySellersAboutRecall,
  notifySellersRecallLifted,
} from "@/lib/products/recall-notify";
import { applyRecall, clearRecall } from "@/lib/products/recall-apply";

export type LifecycleResult = { ok: true; notified?: number } | { ok: false; reason: string };

const fail = (reason: string): LifecycleResult => ({ ok: false, reason });

type Actor =
  | { kind: "OWNER"; userId: string; companyId: string; companyName: string }
  | { kind: "MODERATOR"; userId: string };

/**
 * Кто нажал и вправе ли он. `companyId` — кабинет, из которого нажали: право на раздел
 * читается из базы на каждом вызове, поэтому снятое право действует тем же сеансом (AS).
 */
async function resolveActor(productId: string, companyId: string | null): Promise<
  { ok: true; actor: Actor; product: { id: string; slug: string; name: string; ownerCompanyId: string | null; parentId: string | null; recallActiveAt: Date | null } }
  | { ok: false; reason: string }
> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, reason: "unauth" };

  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null },
    select: { id: true, slug: true, name: true, ownerCompanyId: true, parentId: true, recallActiveAt: true },
  });
  if (!product) return { ok: false, reason: "not_found" };

  const gate = companyId ? await editorCompany(companyId, userId) : null;
  const canEditHere = companyId !== null && canWrite(gate, "products");
  const isModerator = await hasQueueAccess("products", "APPROVE");
  const role = lifecycleActor(product, {
    companyIdsWithProductEdit: canEditHere && companyId ? [companyId] : [],
    isProductModerator: isModerator,
  });
  if (!role) return { ok: false, reason: "forbidden" };
  if (role === "OWNER" && companyId && gate) {
    return { ok: true, actor: { kind: "OWNER", userId, companyId, companyName: gate.displayName }, product };
  }
  return { ok: true, actor: { kind: "MODERATOR", userId }, product };
}

/** Паспорта, которые отзыв затрагивает: сам и — у модели — её варианты (приём `cascadeSupervision` DT). */
async function affectedProductIds(product: { id: string; parentId: string | null }): Promise<string[]> {
  if (product.parentId) return [product.id];
  const variants = await prisma.product.findMany({
    where: { parentId: product.id, deletedAt: null },
    select: { id: true },
  });
  return [product.id, ...variants.map((v) => v.id)];
}

/**
 * Снять с производства — и вернуть обратно. Предложения продавцов это **не гасит**:
 * торговать остатками законно, и гаси их — продавец с полным складом потерял бы товар по
 * слову производителя, который ему ничего не возмещает.
 */
export async function setDiscontinued(input: {
  productId: string;
  companyId: string | null;
  on: boolean;
  note?: string;
}): Promise<LifecycleResult> {
  const found = await resolveActor(input.productId, input.companyId);
  if (!found.ok) return fail(found.reason);
  const { actor, product } = found;

  const note = (input.note ?? "").trim().slice(0, NOTE_MAX) || null;
  await prisma.product.update({
    where: { id: product.id },
    data: input.on
      ? { discontinuedAt: new Date(), discontinuedNote: note }
      : { discontinuedAt: null, discontinuedNote: null },
  });
  if (actor.kind === "OWNER") {
    await logCompanyAction({
      companyId: actor.companyId,
      actorUserId: actor.userId,
      action: input.on ? "PRODUCT_DISCONTINUED" : "PRODUCT_DISCONTINUE_CLEARED",
      subject: product.name,
      meta: { productId: product.id, note },
    });
  } else {
    await logAdminAction({
      actorId: actor.userId,
      action: input.on ? "DISCONTINUE_PRODUCT" : "UNDISCONTINUE_PRODUCT",
      targetType: "Product",
      targetId: product.id,
      details: { note },
    });
  }
  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  return { ok: true };
}

/**
 * Заменён новой моделью. Это **не слияние**: `mergedIntoId` говорит «та же вещь» и уводит
 * 308-м, а замена оставляет старую страницу живой — по ней есть чеки, отзывы и инструкция
 * у тех, кто вещь уже купил.
 */
export async function setReplacement(input: {
  productId: string;
  companyId: string | null;
  /** Адрес или номер новой модели; пусто — снять замену. */
  replacement: string | null;
}): Promise<LifecycleResult> {
  const found = await resolveActor(input.productId, input.companyId);
  if (!found.ok) return fail(found.reason);
  const { actor, product } = found;

  const raw = (input.replacement ?? "").trim();
  if (!raw) {
    await prisma.product.update({ where: { id: product.id }, data: { replacedByProductId: null } });
    if (actor.kind === "OWNER") {
      await logCompanyAction({
        companyId: actor.companyId,
        actorUserId: actor.userId,
        action: "PRODUCT_REPLACEMENT_CLEARED",
        subject: product.name,
        meta: { productId: product.id },
      });
    }
    revalidatePath(`/[locale]/product/${product.slug}`, "page");
    return { ok: true };
  }

  const next = await prisma.product.findFirst({
    where: { deletedAt: null, OR: [{ id: raw }, { slug: raw }, { gtin: raw }] },
    select: { id: true, slug: true, name: true, publishedAt: true, replacedByProductId: true, mergedIntoId: true },
  });
  const check = checkReplacement(product, next);
  if (!check.ok) return fail(check.reason);

  await prisma.product.update({ where: { id: product.id }, data: { replacedByProductId: next!.id } });
  if (actor.kind === "OWNER") {
    await logCompanyAction({
      companyId: actor.companyId,
      actorUserId: actor.userId,
      action: "PRODUCT_REPLACED",
      subject: product.name,
      meta: { productId: product.id, replacementId: next!.id, replacementName: next!.name },
    });
  } else {
    await logAdminAction({
      actorId: actor.userId,
      action: "REPLACE_PRODUCT",
      targetType: "Product",
      targetId: product.id,
      details: { replacementId: next!.id },
    });
  }
  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  return { ok: true };
}

/**
 * Объявить отзыв партии. Живой отзыв у паспорта один: второй означал бы две причины, две
 * инструкции и два вида при одном hold — покупатель не понял бы, какая из них про его
 * вещь. Отзыв у модели каскадит на варианты (приём надзора DT): это одно решение
 * производителя, а не тринадцать.
 */
export async function declareRecall(input: {
  productId: string;
  companyId: string | null;
  mode: string;
  scope: string;
  batches: string | null;
  reason: string;
  instruction: string;
}): Promise<LifecycleResult> {
  const found = await resolveActor(input.productId, input.companyId);
  if (!found.ok) return fail(found.reason);
  const { actor, product } = found;
  if (!canDeclareRecall(product)) return fail("recall_active");

  const parsed = parseRecall(input);
  if (!parsed.ok) return fail(parsed.reason);
  const v = parsed.value;

  const ids = await affectedProductIds(product);
  const now = new Date();
  const { recall, applied } = await prisma.$transaction(async (tx) => {
    const row = await tx.productRecall.create({
      data: {
        productId: product.id,
        companyId: actor.kind === "OWNER" ? actor.companyId : null,
        userId: actor.userId,
        mode: v.mode,
        scope: v.scope,
        batchCodes: v.codes,
        batches: v.batches,
        reason: v.reason,
        instruction: v.instruction,
      },
      select: { id: true },
    });
    await tx.product.updateMany({ where: { id: { in: ids } }, data: { recallActiveAt: now } });
    // Адресно гасим, когда знаем; не знаем — гасим целиком (`sellerRecallHold`, слайс EZ).
    // Hold ставится и приостановленным предложениям: иначе снятие паузы вернуло бы
    // торговлю отозванной вещью в обход отзыва.
    const summary = await applyRecall(tx, {
      recallId: row.id,
      scope: v.scope,
      codes: v.codes,
      productIds: ids,
      now,
    });
    return { recall: row, applied: summary };
  });

  const notice = {
    productId: product.id,
    productSlug: product.slug,
    productName: product.name,
    mode: v.mode,
    scope: v.scope,
    codes: v.codes,
    batches: v.batches,
    reason: v.reason,
    instruction: v.instruction,
  };
  // Оповещения — после коммита: сорвавшееся письмо не должно откатывать погашенную торговлю.
  const [, buyers] = await Promise.all([
    notifySellersAboutRecall(notice, actor.kind === "OWNER" ? actor.companyId : null, ids),
    notifyBuyersAboutRecall(notice, ids),
  ]);
  await prisma.productRecall.update({ where: { id: recall.id }, data: { noticedBuyers: buyers } });

  // Оповещение учётным системам (слайс EO, ТЗ 16.3 «отзыв партии»). Веером по каждому
  // затронутому паспорту: продавец, у которого на витрине только один вариант, обязан
  // узнать именно про него.
  await emitRecallEvents({
    kind: "PASSPORT_RECALLED",
    productIds: ids,
    actorCompanyId: actor.kind === "OWNER" ? actor.companyId : null,
    actorUserId: actor.userId,
    data: { mode: v.mode, batches: v.batches, reason: v.reason, instruction: v.instruction },
  });

  if (actor.kind === "OWNER") {
    await logCompanyAction({
      companyId: actor.companyId,
      actorUserId: actor.userId,
      action: "PRODUCT_RECALL_DECLARED",
      subject: product.name,
      meta: {
        productId: product.id,
        mode: v.mode,
        scope: v.scope,
        codes: v.codes,
        offersHeld: applied.offersHeld,
        lotsFlagged: applied.lotsFlagged,
        buyers,
      },
    });
  } else {
    await logAdminAction({
      actorId: actor.userId,
      action: "DECLARE_PRODUCT_RECALL",
      targetType: "Product",
      targetId: product.id,
      details: { mode: v.mode, scope: v.scope, codes: v.codes, offersHeld: applied.offersHeld, buyers },
    });
  }
  revalidatePath("/", "layout");
  return { ok: true, notified: buyers };
}

/** Отменить отзыв: тревога ложная или причина устранена. Причина обязательна — запись без неё через год не значит ничего. */
export async function liftRecall(input: {
  recallId: string;
  companyId: string | null;
  reason: string;
}): Promise<LifecycleResult> {
  const recall = await prisma.productRecall.findUnique({
    where: { id: input.recallId },
    select: { id: true, productId: true, liftedAt: true, companyId: true },
  });
  if (!recall) return fail("not_found");
  const found = await resolveActor(recall.productId, input.companyId);
  if (!found.ok) return fail(found.reason);
  const { actor, product } = found;
  if (recall.liftedAt) return fail("already_lifted");

  const reason = input.reason.trim();
  // Свой код отказа: «коротко укажите, в чём проблема» написано про причину отзыва, а
  // здесь спрашивается причина его отмены — отказ, говорящий про чужое поле, уже был
  // дефектом в BI и DN.
  if (reason.length < REASON_MIN) return fail("lift_reason_required");

  const ids = await affectedProductIds(product);
  await prisma.$transaction(async (tx) => {
    await tx.productRecall.update({
      where: { id: recall.id },
      data: { liftedAt: new Date(), liftedById: actor.userId, liftReason: reason.slice(0, 2000) },
    });
    await tx.product.updateMany({ where: { id: { in: ids } }, data: { recallActiveAt: null } });
    // Пометки партий и снимки остатка снимает та же дверь, что их ставила (слайс EZ).
    await clearRecall(tx, { recallId: recall.id, productIds: ids });
  });

  await notifySellersRecallLifted(
    { productId: product.id, productName: product.name },
    actor.kind === "OWNER" ? actor.companyId : null,
  );
  await emitRecallEvents({
    kind: "PASSPORT_RECALL_LIFTED",
    productIds: ids,
    actorCompanyId: actor.kind === "OWNER" ? actor.companyId : null,
    actorUserId: actor.userId,
    data: { reason: reason.slice(0, 500) },
  });

  if (actor.kind === "OWNER") {
    await logCompanyAction({
      companyId: actor.companyId,
      actorUserId: actor.userId,
      action: "PRODUCT_RECALL_LIFTED",
      subject: product.name,
      meta: { productId: product.id, reason: reason.slice(0, 500) },
    });
  } else {
    await logAdminAction({
      actorId: actor.userId,
      action: "LIFT_PRODUCT_RECALL",
      targetType: "Product",
      targetId: product.id,
      details: { reason: reason.slice(0, 500) },
    });
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * «Проверил, отозванных партий у меня нет» — заявление продавца под его подписью, которое
 * возвращает его предложение на витрину. Только при виде «снять с продажи»: при
 * «заблокировать» такой двери нет вовсе (правило BI — обманка хуже отказа). Право —
 * `pricing`: тем же правом продавец ставит и снимает паузу своего предложения.
 */
export async function confirmRecallCheck(input: {
  recallId: string;
  companyId: string;
  note?: string;
}): Promise<LifecycleResult> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return fail("unauth");
  const gate = await editorCompany(input.companyId, userId);
  if (!canWrite(gate, "pricing")) return fail("forbidden");

  const recall = await prisma.productRecall.findUnique({
    where: { id: input.recallId },
    select: { id: true, productId: true, mode: true, liftedAt: true, product: { select: { name: true, slug: true } } },
  });
  if (!recall) return fail("not_found");
  if (!canSellerClearHold(recall)) return fail("recall_blocks");

  const offer = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId: input.companyId, productId: recall.productId } },
    select: { id: true },
  });
  if (!offer) return fail("offer_not_found");

  const note = (input.note ?? "").trim().slice(0, NOTE_MAX) || null;
  await prisma.$transaction([
    prisma.productRecallCheck.upsert({
      where: { recallId_companyId: { recallId: recall.id, companyId: input.companyId } },
      create: { recallId: recall.id, companyId: input.companyId, userId, note },
      update: { userId, note },
    }),
    prisma.productOffer.update({ where: { id: offer.id }, data: { recallHoldAt: null } }),
  ]);
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: userId,
    action: "PRODUCT_RECALL_CHECKED",
    subject: recall.product.name,
    meta: { productId: recall.productId, recallId: recall.id, note },
  });
  revalidatePath(`/[locale]/product/${recall.product.slug}`, "page");
  return { ok: true };
}
