/**
 * Заявка продавца на продажу (ТЗ WPP 9.2 и 16.1 «запрос разрешения на продажу по
 * странам») — **единственная дверь**.
 *
 * Жила внутри `src/app/actions/seller-access.ts`; вынесена в слайсе EN, потому что то же
 * пишет `POST /api/merchant/v1/seller-access`. Право здесь не проверяется: у человека его
 * спрашивает `canWrite(gate, "pricing")` («просит тот, кто вправе поставить цену»), у
 * ключа — `offers:write`, и это два разных вопроса к двум разным сущностям.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logCompanyAction } from "@/lib/company-team/journal";
import { canAskAccess, cleanRequestConditions } from "@/lib/products/seller-access";
import { readAccessProduct, readSellerAccess } from "@/lib/products/seller-access-read";
import { MAX_END_USE_NOTE, parseSellScope } from "@/lib/export-control/rules";
import { notifyPassportEvent } from "@/lib/products/notify";
import { actorExcludeUserId, actorMeta, actorUserId, type WriteActor } from "@/lib/write-actor";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

export type AccessRequestInput = {
  companyId: string;
  productId: string;
  actor: WriteActor;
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
};

export async function requestAccess(
  input: AccessRequestInput,
): Promise<{ ok: true; slug: string } | Fail> {
  const product = await readAccessProduct(input.productId);
  if (!product) return fail("not_found");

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
    requestedById: actorUserId(input.actor),
  };
  await prisma.sellerAccessRequest.upsert({
    where: { productId_companyId: { productId: input.productId, companyId: input.companyId } },
    create: { productId: input.productId, companyId: input.companyId, ...data },
    update: data,
  });

  await logCompanyAction({
    companyId: input.companyId,
    actorUserId: actorUserId(input.actor),
    action: "SELLER_ACCESS_REQUESTED",
    subject: product.slug,
    meta: { price: c.price, currency: c.currency, ...actorMeta(input.actor) },
  });
  await notifyPassportEvent({
    kind: "access_requested",
    companyId: view.actorCompanyId,
    productId: product.id,
    productName: product.name,
    number: product.slug,
    actor: input.actor.name,
    excludeUserId: actorExcludeUserId(input.actor),
  });
  return { ok: true as const, slug: product.slug };
}
