"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { logCompanyAction } from "@/lib/company-team/journal";
import { editorCompany, canWrite } from "@/lib/products/editor-company";
import {
  MAX_CONDITIONS,
  MAX_DEALERS,
  canAskAccess,
  cleanRequestConditions,
  isSellerAccessMode,
  reasonOk,
  sellerAccessActor,
  type SellerAccessMode,
} from "@/lib/products/seller-access";
import { readAccessProduct, readSellerAccess } from "@/lib/products/seller-access-read";
import { MAX_END_USE_NOTE, parseCountryDecisions, parseSellScope } from "@/lib/export-control/rules";
import { applyOfferHold } from "@/lib/export-control/apply";
import { notifyPassportEvent } from "@/lib/products/notify";
import { Prisma } from "@prisma/client";

/**
 * Разрешение производителя на продажу (ТЗ WPP 9.2), слайс EF.
 *
 * Две стороны в одном файле с разными калитками: распоряжающийся паспортом ставит режим,
 * ведёт список дилеров и решает заявки; продавец просит разрешение. Распоряжается только
 * стюард — хозяин паспорта, а у черновика завёдшее его предприятие (`sellerAccessActor`);
 * у опубликованного бесхозного паспорта режимом не управляет никто.
 */

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function viewerId(): Promise<string | null> {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

/** Калитка распоряжающегося: право на паспорта и он же стюард. */
async function asActor(companyId: string, productId: string) {
  const userId = await viewerId();
  if (!userId) return { error: fail("unauth") } as const;
  const product = await readAccessProduct(productId);
  if (!product) return { error: fail("not_found") } as const;
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "products")) return { error: fail("forbidden") } as const;
  if (sellerAccessActor(product) !== companyId) return { error: fail("not_steward") } as const;
  return { userId, product, gate } as const;
}

function touch(slug: string, companyId: string) {
  revalidatePath(`/[locale]/product/${slug}`, "page");
  revalidatePath(`/[locale]/companies/${companyId}`, "page");
}

/** Режим доступа к этому паспорту. Галочка ставит его и умолчанием **новым** паспортам. */
export async function setSellerAccessMode(input: {
  companyId: string;
  productId: string;
  mode: string;
  applyToNew?: boolean;
}) {
  const ctx = await asActor(input.companyId, input.productId);
  if ("error" in ctx) return ctx.error;
  if (!isSellerAccessMode(input.mode)) return fail("mode_invalid");
  const mode: SellerAccessMode = input.mode;

  await prisma.product.update({ where: { id: input.productId }, data: { sellerAccess: mode } });
  // Умолчание предприятия трогает только **новые** паспорта: «применить ко всем сразу»
  // переписало бы режим живых паспортов, по которым уже выданы разрешения.
  if (input.applyToNew) {
    await prisma.company.update({ where: { id: input.companyId }, data: { sellerAccessDefault: mode } });
  }
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: ctx.userId,
    action: "SELLER_ACCESS_MODE_SET",
    subject: ctx.product.slug,
    meta: { mode, applyToNew: Boolean(input.applyToNew) },
  });
  touch(ctx.product.slug, input.companyId);
  return { ok: true as const, mode };
}

/**
 * Заявка продавца. Условия — его заявление словами: платформа их не проверяет и говорит
 * это рядом с полем (минимальной цены мы не считаем — это раздел 18 ТЗ).
 */
export async function requestSellerAccess(input: {
  companyId: string;
  productId: string;
  price?: string;
  currency?: string;
  unit?: string;
  cashbackPercent?: string;
  note?: string;
  /// Страны и каналы продаж плюс сведения о конечном использовании (ТЗ 9.3, слайс EG):
  /// разрешение производителя выдаётся **по каждой стране отдельно**, поэтому просить
  /// нужно страны, а не «регион продаж» словами.
  countries?: string[];
  channels?: string[];
  endUseNote?: string;
}) {
  const userId = await viewerId();
  if (!userId) return fail("unauth");
  const product = await readAccessProduct(input.productId);
  if (!product) return fail("not_found");
  const gate = await editorCompany(input.companyId, userId);
  // Просит тот, кто вправе поставить цену: заявка и есть просьба пустить его на витрину.
  if (!canWrite(gate, "pricing")) return fail("forbidden");

  const view = await readSellerAccess(product, input.companyId);
  if (view.state === "allow") return fail("already_allowed");
  if (!canAskAccess(view.state)) {
    // `pending` — заявка уже у хозяина; `deny` — режим «только авторизованные», и
    // висящая заявка, которую никто не одобрит, была бы обманкой (правило BI).
    return fail(view.state === "pending" ? "already_pending" : "not_authorized");
  }

  const c = cleanRequestConditions(input);
  // Страны и каналы разбирает модуль экспортного контроля: правило одно на заявку, на
  // форму предложения и на массовую загрузку (вторая копия разошлась бы с первой).
  const scope = parseSellScope({
    countries: input.countries ?? [],
    channels: input.channels ?? ["OFFLINE"],
  });
  if (!scope.ok) return fail(scope.reason);
  // Страна, которую производитель запретил вовсе, заявкой не обходится: просить
  // разрешение там, где его не дадут по построению, значило бы поставить обманку.
  const banned = await prisma.product.findUnique({
    where: { id: input.productId },
    select: { exportBannedCountries: true, exportRequiresEndUse: true },
  });
  if (banned && scope.value.countries.some((code) => banned.exportBannedCountries.includes(code))) {
    return fail("country_banned");
  }
  const endUse = typeof input.endUseNote === "string" ? input.endUseNote.trim().slice(0, MAX_END_USE_NOTE) : "";
  // Производитель требует заявление о конечном использовании — без него заявка не
  // принимается: это его форма, а не наша любезность (ТЗ 9.3).
  if (banned?.exportRequiresEndUse && !endUse) return fail("end_use_required");

  const data = {
    price: c.price === null ? null : new Prisma.Decimal(c.price),
    currency: c.currency,
    unit: c.unit,
    cashbackPercent: c.cashbackPercent === null ? null : new Prisma.Decimal(c.cashbackPercent),
    note: c.note,
    countries: scope.value.countries,
    channels: scope.value.channels,
    endUseNote: endUse || null,
    countryDecisions: Prisma.DbNull,
    status: "PENDING" as const,
    // Повторная заявка переписывает строку, а прежнее решение остаётся в журнале
    // предприятия: отказ навсегда означал бы, что одно «нет» закрывает товар на годы.
    decidedAt: null,
    decidedById: null,
    decisionReason: null,
    conditions: null,
    revokedAt: null,
    revokeReason: null,
    requestedById: userId,
  };
  await prisma.sellerAccessRequest.upsert({
    where: { productId_companyId: { productId: input.productId, companyId: input.companyId } },
    create: { productId: input.productId, companyId: input.companyId, ...data },
    update: data,
  });

  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: userId,
    action: "SELLER_ACCESS_REQUESTED",
    subject: product.slug,
    meta: { price: c.price, currency: c.currency },
  });
  await notifyPassportEvent({
    kind: "access_requested",
    companyId: view.actorCompanyId,
    productId: product.id,
    productName: product.name,
    number: product.slug,
    actor: gate?.displayName ?? null,
    excludeUserId: userId,
  });
  touch(product.slug, input.companyId);
  return { ok: true as const };
}

/**
 * Решение хозяина. «Одобрить с условиями» — тот же исход `APPROVED` плюс текст условий,
 * который видит продавец: отдельного состояния под него не заводим — подключение либо
 * есть, либо нет, а условия это слова хозяина, которые платформа не контролирует.
 */
export async function decideSellerAccess(input: {
  companyId: string;
  productId: string;
  requestId: string;
  approve: boolean;
  reason?: string;
  conditions?: string;
  /// Решение **по каждой стране** (ТЗ 9.3). Одобрение заявки, в которой продавец назвал
  /// страны, требует хотя бы одной одобренной: иначе «одобрено» не даёт ему ничего, и
  /// предложение гаснет жёстким фильтром сразу после разрешения.
  countryDecisions?: { country: string; status: string; note?: string }[];
}) {
  const ctx = await asActor(input.companyId, input.productId);
  if ("error" in ctx) return ctx.error;
  // Отказ требует причины: «нет» без причины через год не значит ничего (правило AP).
  if (!input.approve && !reasonOk(input.reason)) return fail("reason_required");

  const asked = await prisma.sellerAccessRequest.findFirst({
    where: { id: input.requestId, productId: input.productId },
    select: { countries: true },
  });
  const decisions = parseCountryDecisions(input.countryDecisions ?? []);
  if (input.approve && (asked?.countries.length ?? 0) > 0) {
    const okCountry = decisions.some(
      (d) => d.status === "APPROVED" && (asked?.countries ?? []).includes(d.country),
    );
    if (!okCountry) return fail("countries_undecided");
  }

  const conditions = typeof input.conditions === "string" ? input.conditions.trim().slice(0, MAX_CONDITIONS) : "";
  const done = await prisma.sellerAccessRequest.updateMany({
    where: { id: input.requestId, productId: input.productId, status: "PENDING", revokedAt: null },
    data: {
      status: input.approve ? "APPROVED" : "REJECTED",
      decidedAt: new Date(),
      decidedById: ctx.userId,
      decisionReason: input.approve ? null : (input.reason ?? "").trim(),
      conditions: input.approve && conditions ? conditions : null,
      countryDecisions: decisions.length ? (decisions as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
    },
  });
  if (done.count === 0) return fail("not_pending");

  const row = await prisma.sellerAccessRequest.findUnique({
    where: { id: input.requestId },
    select: { companyId: true },
  });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: ctx.userId,
    action: input.approve ? "SELLER_ACCESS_APPROVED" : "SELLER_ACCESS_REJECTED",
    subject: ctx.product.slug,
    meta: { seller: row?.companyId ?? null, conditions: conditions || null, reason: input.reason ?? null },
  });
  if (row) {
    // Доступность по странам считает один автор — модуль пересчёта: решение по стране
    // снимает или ставит жёсткий фильтр у предложения этого продавца.
    await applyOfferHold(input.productId, row.companyId);
    await notifyPassportEvent({
      kind: input.approve ? "access_approved" : "access_rejected",
      companyId: row.companyId,
      productId: ctx.product.id,
      productName: ctx.product.name,
      number: ctx.product.slug,
      actor: ctx.gate?.displayName ?? null,
      excludeUserId: ctx.userId,
    });
  }
  touch(ctx.product.slug, input.companyId);
  return { ok: true as const };
}

/**
 * Отзыв выданного разрешения (ТЗ 9.2: «владелец может позже отозвать разрешение;
 * предложение продавца снимается с витрины с уведомлением»).
 *
 * Предложение не удаляется, а гаснет свёрткой `accessRevokedAt`: разрешение бывает
 * возвращено, а удаление стёрло бы цену, артикул, ставку налога и условия продавца.
 */
export async function revokeSellerAccess(input: {
  companyId: string;
  productId: string;
  requestId: string;
  reason: string;
}) {
  const ctx = await asActor(input.companyId, input.productId);
  if ("error" in ctx) return ctx.error;
  if (!reasonOk(input.reason)) return fail("reason_required");

  const row = await prisma.sellerAccessRequest.findFirst({
    where: { id: input.requestId, productId: input.productId, revokedAt: null },
    select: { id: true, companyId: true },
  });
  if (!row) return fail("not_found");

  const now = new Date();
  await prisma.$transaction([
    prisma.sellerAccessRequest.update({
      where: { id: row.id },
      data: { revokedAt: now, revokeReason: input.reason.trim(), decidedById: ctx.userId },
    }),
    prisma.productOffer.updateMany({
      where: { productId: input.productId, companyId: row.companyId },
      data: { accessRevokedAt: now },
    }),
  ]);

  // Отзыв разрешения меняет и доступность по странам: обычная страна без разрешения
  // перестаёт быть одобренной (`countryVerdict`), и свёртка должна это отразить.
  await applyOfferHold(input.productId, row.companyId);
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: ctx.userId,
    action: "SELLER_ACCESS_REVOKED",
    subject: ctx.product.slug,
    meta: { seller: row.companyId, reason: input.reason.trim() },
  });
  await notifyPassportEvent({
    kind: "access_revoked",
    companyId: row.companyId,
    productId: ctx.product.id,
    productName: ctx.product.name,
    number: ctx.product.slug,
    actor: ctx.gate?.displayName ?? null,
    excludeUserId: ctx.userId,
  });
  touch(ctx.product.slug, input.companyId);
  return { ok: true as const };
}

/** Возврат отозванного разрешения — одно действие, а не повторная заявка продавца. */
export async function restoreSellerAccess(input: { companyId: string; productId: string; requestId: string }) {
  const ctx = await asActor(input.companyId, input.productId);
  if ("error" in ctx) return ctx.error;

  const row = await prisma.sellerAccessRequest.findFirst({
    where: { id: input.requestId, productId: input.productId, revokedAt: { not: null } },
    select: { id: true, companyId: true },
  });
  if (!row) return fail("not_found");

  await prisma.$transaction([
    prisma.sellerAccessRequest.update({
      where: { id: row.id },
      data: { revokedAt: null, revokeReason: null, status: "APPROVED", decidedAt: new Date(), decidedById: ctx.userId },
    }),
    prisma.productOffer.updateMany({
      where: { productId: input.productId, companyId: row.companyId },
      data: { accessRevokedAt: null },
    }),
  ]);

  await applyOfferHold(input.productId, row.companyId);
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: ctx.userId,
    action: "SELLER_ACCESS_RESTORED",
    subject: ctx.product.slug,
    meta: { seller: row.companyId },
  });
  await notifyPassportEvent({
    kind: "access_approved",
    companyId: row.companyId,
    productId: ctx.product.id,
    productName: ctx.product.name,
    number: ctx.product.slug,
    actor: ctx.gate?.displayName ?? null,
    excludeUserId: ctx.userId,
  });
  touch(ctx.product.slug, input.companyId);
  return { ok: true as const };
}

/**
 * Список дилеров предприятия — он же правило автоодобрения режима «только авторизованные».
 *
 * Дилер называется так, как его можно назвать однозначно: идентификатором его витрины или
 * точным названием, если совпадение **единственное**. Неоднозначное имя — отказ, а не
 * выбор первого (правило CJ: по похожести не опознаём).
 */
export async function addDealer(input: { companyId: string; identifier: string; note?: string }) {
  const userId = await viewerId();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(input.companyId, userId);
  if (!canWrite(gate, "products")) return fail("forbidden");

  const needle = input.identifier.trim();
  if (needle.length < 2) return fail("dealer_not_found");

  const count = await prisma.companyDealer.count({ where: { ownerCompanyId: input.companyId } });
  if (count >= MAX_DEALERS) return fail("too_many_dealers");

  const live = { status: "APPROVED" as const, deletedAt: null, suspendedAt: null };
  const byId = await prisma.company.findFirst({ where: { id: needle, ...live }, select: { id: true, displayName: true } });
  let dealer = byId;
  if (!dealer) {
    const matches = await prisma.company.findMany({
      where: {
        ...live,
        OR: [
          { displayName: { equals: needle, mode: "insensitive" } },
          { legalName: { equals: needle, mode: "insensitive" } },
        ],
      },
      select: { id: true, displayName: true },
      take: 3,
    });
    if (matches.length === 0) return fail("dealer_not_found");
    if (matches.length > 1) return fail("dealer_ambiguous");
    dealer = matches[0];
  }
  if (dealer.id === input.companyId) return fail("dealer_self");

  await prisma.companyDealer.upsert({
    where: { ownerCompanyId_dealerCompanyId: { ownerCompanyId: input.companyId, dealerCompanyId: dealer.id } },
    create: {
      ownerCompanyId: input.companyId,
      dealerCompanyId: dealer.id,
      note: input.note?.trim() ? input.note.trim().slice(0, 200) : null,
      addedById: userId,
    },
    update: { note: input.note?.trim() ? input.note.trim().slice(0, 200) : null },
  });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: userId,
    action: "DEALER_ADDED",
    subject: dealer.displayName,
  });
  return { ok: true as const, name: dealer.displayName };
}

export async function removeDealer(input: { companyId: string; dealerId: string }) {
  const userId = await viewerId();
  if (!userId) return fail("unauth");
  const gate = await editorCompany(input.companyId, userId);
  if (!canWrite(gate, "products")) return fail("forbidden");

  const row = await prisma.companyDealer.findFirst({
    where: { id: input.dealerId, ownerCompanyId: input.companyId },
    select: { id: true, dealerCompany: { select: { displayName: true } } },
  });
  if (!row) return fail("not_found");
  await prisma.companyDealer.delete({ where: { id: row.id } });
  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: userId,
    action: "DEALER_REMOVED",
    subject: row.dealerCompany.displayName,
  });
  return { ok: true as const };
}

/**
 * Правка решений по странам у уже решённой заявки (ТЗ 9.3: «в админке производителя
 * запрос показывается в разрезе стран: по каждой — одобрить, одобрить с условиями,
 * отклонить»). Производитель передумал по одной стране — это не новая заявка и не отзыв
 * разрешения целиком: второй путь к тому же состоянию означал бы двух авторов решения.
 *
 * Снятие последней одобренной страны разрешения **не отзывает** — предложение гаснет
 * жёстким фильтром с причиной «ни одна страна не разрешена», и это видно продавцу
 * словами. Отзыв разрешения — отдельное решение и отдельная кнопка.
 */
export async function setSellerCountries(input: {
  companyId: string;
  productId: string;
  requestId: string;
  countryDecisions: { country: string; status: string; note?: string }[];
}) {
  const ctx = await asActor(input.companyId, input.productId);
  if ("error" in ctx) return ctx.error;

  const row = await prisma.sellerAccessRequest.findFirst({
    where: { id: input.requestId, productId: input.productId },
    select: { id: true, companyId: true, countries: true },
  });
  if (!row) return fail("not_found");

  const decisions = parseCountryDecisions(input.countryDecisions);
  await prisma.sellerAccessRequest.update({
    where: { id: row.id },
    data: {
      countryDecisions: decisions.length ? (decisions as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      decidedById: ctx.userId,
    },
  });
  const applied = await applyOfferHold(input.productId, row.companyId);

  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: ctx.userId,
    action: "SELLER_COUNTRIES_DECIDED",
    subject: ctx.product.slug,
    meta: {
      seller: row.companyId,
      approved: decisions.filter((d) => d.status === "APPROVED").map((d) => d.country),
      rejected: decisions.filter((d) => d.status === "REJECTED").map((d) => d.country),
      hold: applied.state?.hold ?? null,
    },
  });
  if (applied.changed) {
    await notifyPassportEvent({
      kind: applied.state?.hold ? "export_hold" : "export_hold_lifted",
      companyId: row.companyId,
      productId: ctx.product.id,
      productName: ctx.product.name,
      number: ctx.product.slug,
      actor: ctx.gate?.displayName ?? null,
      excludeUserId: ctx.userId,
    });
  }
  touch(ctx.product.slug, input.companyId);
  return { ok: true as const, hold: applied.state?.hold ?? false };
}
