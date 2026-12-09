"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { sellerAccessAllows } from "@/lib/products/seller-access";
import { readAccessProduct, readSellerAccess } from "@/lib/products/seller-access-read";
import { applyOfferHold } from "@/lib/export-control/apply";
import { applyLicenseHold } from "@/lib/products/license-hold";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { slugCandidates, slugify } from "@/lib/slugify";
import { can } from "@/lib/company-team/permissions";
import { logCompanyAction } from "@/lib/company-team/journal";
import { editorCompany } from "@/lib/products/editor-company";
import { DAILY_PRODUCTS, withinDailyLimit } from "@/lib/products/rules";
import { PUBLISH_CONSENT_VERSION } from "@/lib/products/publish";
import { stewardCompanyId } from "@/lib/products/notify";
import { parseCsv } from "@/lib/products/import/csv";
import { PRICE_COLUMNS, mapHeader, recordOf } from "@/lib/products/import/columns";
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, readRow, type ReadRow } from "@/lib/products/import/rows";
import { matchRows, summarize, type RowDecision } from "@/lib/products/import/match";
import { buildLookup } from "@/lib/products/import/lookup";
import { readPolicyRows } from "@/lib/policies/read";
import { policyForNewPassport } from "@/lib/policies/resolve";
import { policyPassportPatch } from "@/lib/policies/apply";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

function dayAgo(): Date {
  return new Date(Date.now() - 86_400_000);
}

async function freeSlug(name: string): Promise<string> {
  const base = slugify(name, "product");
  for (const candidate of slugCandidates(base, 6)) {
    const taken = await prisma.product.findUnique({ where: { slug: candidate }, select: { id: true } });
    if (!taken) return candidate;
  }
  return `${base}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Загрузка файла номенклатуры (ТЗ WPP 12.2), слайс DU.
 *
 * Текст, а не файл: у CSV нет приватного корня и нет нужды в своём маршруте загрузки —
 * браузер читает файл сам и присылает строку. Отсюда и потолок в байтах.
 */
export async function uploadProductImport(companyId: string, fileName: string, text: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const company = await editorCompany(companyId, userId);
  if (!company || !can(company.permissions, "products", "EDIT")) return fail("forbidden");
  // Пакет заводит паспорта, а их заводит залистованное и не снятое надзором предприятие
  // (то же правило, что у формы: `editKind`).
  if (company.status !== "APPROVED" || company.suspendedAt || company.deletedAt) return fail("not_listed");

  if (typeof text !== "string" || !text.trim()) return fail("empty");
  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES) return fail("file_too_big");

  const parsed = parseCsv(text);
  if (!parsed.ok) return fail(parsed.reason);

  const map = mapHeader(parsed.header);
  // Ни одного знакомого столбца — это не наш шаблон, и разбирать его догадками нельзя.
  if (map.known.length === 0) return fail("no_columns");
  if (parsed.rows.length > MAX_IMPORT_ROWS) return fail("too_many_rows");

  const priceColumns = PRICE_COLUMNS.filter((c) => map.index[c] !== undefined);
  // Отказ громкий и всем файлом: применить половину молча хуже отказа (правило BI).
  if (priceColumns.length > 0 && !can(company.permissions, "pricing", "EDIT")) {
    return { ok: false as const, reason: "pricing_forbidden" as const, columns: priceColumns };
  }

  const rows = parsed.rows.map((cells, i) => ({
    lineNo: i + 2, // первая строка файла — заголовок, и человек считает строки как Excel
    record: recordOf(cells, map),
  }));
  const read: { lineNo: number; row: ReadRow }[] = rows.map((r) => ({ lineNo: r.lineNo, row: readRow(r.record) }));

  const lookup = await buildLookup(companyId, read);
  const matched = matchRows(read, lookup);

  const created = await prisma.$transaction(async (tx) => {
    // Новый файл гасит прежний непримененный пакет: двух открытых не бывает, иначе
    // человек подписывает не тот, который читал (прецедент BM).
    await tx.productImport.updateMany({
      where: { companyId, status: "PARSED" },
      data: { status: "CANCELLED" },
    });
    const batch = await tx.productImport.create({
      data: {
        companyId,
        createdById: userId,
        fileName: String(fileName ?? "").slice(0, 200) || "catalog.csv",
        rowCount: matched.length,
      },
      select: { id: true },
    });
    await tx.productImportRow.createMany({
      data: matched.map((m, i) => ({
        importId: batch.id,
        lineNo: m.lineNo,
        raw: rows[i].record as never,
        match: m.match,
        productId: m.productId,
        candidates: (m.candidates.length ? m.candidates : null) as never,
        error: m.error,
        decision: m.decision,
      })),
    });
    return batch;
  });

  return {
    ok: true as const,
    importId: created.id,
    unknownColumns: map.unknown,
    summary: summarize(matched),
  };
}

/** Решение по спорной строке: подключить к найденному, завести новый или пропустить. */
export async function setImportRowDecision(
  companyId: string,
  rowId: string,
  decision: RowDecision,
  productId?: string | null,
) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const company = await editorCompany(companyId, userId);
  if (!company || !can(company.permissions, "products", "EDIT")) return fail("forbidden");

  const row = await prisma.productImportRow.findUnique({
    where: { id: rowId },
    select: { id: true, raw: true, appliedAt: true, candidates: true, import: { select: { id: true, companyId: true, status: true } } },
  });
  if (!row || row.import.companyId !== companyId) return fail("not_found");
  if (row.import.status !== "PARSED") return fail("closed");
  if (row.appliedAt) return fail("already_applied");

  if (decision === "SKIP") {
    await prisma.productImportRow.update({ where: { id: rowId }, data: { decision: "SKIP", productId: null } });
    return { ok: true as const };
  }

  if (decision === "ATTACH") {
    // Подключить можно только к тому, что строке и предлагали: иначе прямым запросом
    // предложение уехало бы к любому паспорту (дыра BA).
    const candidates = Array.isArray(row.candidates) ? (row.candidates as { id: string }[]) : [];
    if (!productId || !candidates.some((c) => c.id === productId)) return fail("candidate_unknown");
    await prisma.productImportRow.update({ where: { id: rowId }, data: { decision: "ATTACH", productId } });
    return { ok: true as const };
  }

  if (decision === "CREATE") {
    // Завести новый паспорт можно, только если поля строки годны: отказ назовём сейчас,
    // а не на применении пакета.
    const parsedRow = readRow(row.raw as never);
    if (parsedRow.hardError) return fail(parsedRow.hardError);
    if (parsedRow.productError) return fail(parsedRow.productError);
    await prisma.productImportRow.update({ where: { id: rowId }, data: { decision: "CREATE", productId: null } });
    return { ok: true as const };
  }

  return fail("decision_invalid");
}

export async function cancelProductImport(companyId: string, importId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const company = await editorCompany(companyId, userId);
  if (!company || !can(company.permissions, "products", "EDIT")) return fail("forbidden");
  const batch = await prisma.productImport.findUnique({ where: { id: importId }, select: { companyId: true, status: true } });
  if (!batch || batch.companyId !== companyId) return fail("not_found");
  if (batch.status !== "PARSED") return fail("closed");
  await prisma.productImport.update({ where: { id: importId }, data: { status: "CANCELLED" } });
  return { ok: true as const };
}

/**
 * Применение пакета: одна подпись на все строки (ТЗ 12.2).
 *
 * Созданные паспорта остаются **черновиками**: публиковать можно взявший L1 — имя,
 * категория и хотя бы один кадр (DG, DH), — а кадров в таблице не бывает. Подпись при
 * этом не пропадает: её версия пишется каждому созданному паспорту, и публикация потом
 * не спрашивает согласие второй раз.
 */
export async function applyProductImport(companyId: string, importId: string, consent: boolean) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const company = await editorCompany(companyId, userId);
  if (!company || !can(company.permissions, "products", "EDIT")) return fail("forbidden");
  if (company.status !== "APPROVED" || company.suspendedAt || company.deletedAt) return fail("not_listed");
  if (!consent) return fail("consent_required");

  const batch = await prisma.productImport.findUnique({
    where: { id: importId },
    select: { id: true, companyId: true, status: true, signedAt: true, fileName: true },
  });
  if (!batch || batch.companyId !== companyId) return fail("not_found");
  if (batch.status !== "PARSED") return fail("closed");

  const rows = await prisma.productImportRow.findMany({
    where: { importId, appliedAt: null, decision: { in: ["ATTACH", "CREATE"] } },
    orderBy: { lineNo: "asc" },
    select: { id: true, lineNo: true, raw: true, decision: true, productId: true },
  });

  // Суточный потолок новых паспортов считается тем же счётчиком, что у формы: пакет не
  // обходит ограничитель, который человек обойти не может (правило CO).
  const madeToday = await prisma.product.count({
    where: { createdByCompanyId: companyId, createdAt: { gte: dayAgo() } },
  });
  let made = madeToday;

  const canPrice = can(company.permissions, "pricing", "EDIT");
  let attached = 0;
  let createdCount = 0;
  let skipped = 0;
  const touchedSlugs: string[] = [];

  if (!batch.signedAt) {
    await prisma.productImport.update({
      where: { id: importId },
      data: { consentVersion: PUBLISH_CONSENT_VERSION, signedById: userId, signedAt: new Date() },
    });
  }

  // Шаблоны читаются один раз на пакет: запрос на строку был бы дефектом
  // производительности (прецедент AD).
  const policyRows = await readPolicyRows(companyId);

  for (const row of rows) {
    const parsedRow = readRow(row.raw as never);
    const finish = (outcome: string, resultProductId?: string | null) =>
      prisma.productImportRow.update({
        where: { id: row.id },
        data: { appliedAt: new Date(), outcome, resultProductId: resultProductId ?? null },
      });

    if (parsedRow.hardError) {
      await finish(parsedRow.hardError);
      skipped += 1;
      continue;
    }

    if (row.decision === "ATTACH") {
      if (!row.productId) {
        await finish("not_found");
        skipped += 1;
        continue;
      }
      const product = await prisma.product.findFirst({
        where: { id: row.productId, deletedAt: null, suspendedAt: null, mergedIntoId: null },
        select: { id: true, slug: true, publishedAt: true, ownerCompanyId: true, createdByCompanyId: true },
      });
      if (!product) {
        await finish("product_unavailable");
        skipped += 1;
        continue;
      }
      // Чужой черновик предложения не принимает (решение DH): его страницы продавец не
      // видит, и цена вела бы в никуда.
      if (!product.publishedAt && stewardCompanyId(product) !== companyId) {
        await finish("product_unavailable");
        skipped += 1;
        continue;
      }
      const result = await attachOffer(companyId, product.id, parsedRow, canPrice);
      await finish(result, product.id);
      if (result === "attached") {
        attached += 1;
        touchedSlugs.push(product.slug);
      } else skipped += 1;
      continue;
    }

    // CREATE
    if (!withinDailyLimit(made, DAILY_PRODUCTS)) {
      // Строка остаётся неприменённой: пакет не закрывается, и завтра её можно применить.
      skipped += 1;
      continue;
    }
    if (parsedRow.productError) {
      await finish(parsedRow.productError);
      skipped += 1;
      continue;
    }
    const data = parsedRow.product as Record<string, unknown>;
    if (parsedRow.keys.gtin) {
      const taken = await prisma.product.findFirst({
        where: { gtin: parsedRow.keys.gtin, deletedAt: null },
        select: { id: true, publishedAt: true },
      });
      // Код мог уйти другому пакету между разбором и применением: склейка по штрихкоду и
      // есть смысл кода.
      if (taken) {
        await finish(taken.publishedAt ? "gtin_taken" : "gtin_taken_draft", taken.id);
        skipped += 1;
        continue;
      }
    }

    const slug = await freeSlug(String(data.name));
    // Политика предприятия (слайс ES) заполняет пачку так же, как одиночное заведение:
    // иначе «политика работает только в мастере» — обещание, верное наполовину.
    const policy = policyForNewPassport(policyRows, String(data.category));
    const product = await prisma.product.create({
      data: {
        slug,
        createdByCompanyId: companyId,
        ...policyPassportPatch(policy),
        name: String(data.name),
        kind: data.kind as never,
        brand: (data.brand as string) ?? null,
        manufacturerName: (data.manufacturerName as string) ?? null,
        category: String(data.category),
        language: String(data.language),
        gtin: parsedRow.keys.gtin,
        description: String(data.description ?? ""),
        usage: (data.usage as string) ?? null,
        ingredients: (data.ingredients as string) ?? null,
        attributes: (data.attributes ?? []) as never,
        // Согласие подписано на пакет (ТЗ 12.2): версию пишем сразу, а публикация ждёт
        // первого кадра — и второй подписи уже не попросит.
        publishConsentVersion: PUBLISH_CONSENT_VERSION,
      },
      select: { id: true },
    });
    await prisma.productEdit.create({
      data: {
        productId: product.id,
        companyId,
        userId,
        field: "created",
        after: { name: String(data.name), import: batch.fileName } as never,
      },
    });
    const offerOutcome = await attachOffer(companyId, product.id, parsedRow, canPrice);
    await finish(offerOutcome === "attached" ? "created_with_offer" : "created", product.id);
    made += 1;
    createdCount += 1;
  }

  const left = await prisma.productImportRow.count({
    where: { importId, OR: [{ decision: "PENDING" }, { decision: { in: ["ATTACH", "CREATE"] }, appliedAt: null }] },
  });
  if (left === 0) {
    await prisma.productImport.update({ where: { id: importId }, data: { status: "APPLIED" } });
  }

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "PRODUCTS_IMPORTED",
    subject: batch.fileName,
    meta: { created: createdCount, attached, skipped, left },
  });

  // Освежаем страницы паспортов, которым встала цена. Потолок назван в логе: молчаливое
  // обрезание читалось бы как «обновили все» (правило BK).
  for (const slug of touchedSlugs.slice(0, 100)) {
    revalidatePath(`/[locale]/product/${slug}`, "page");
  }
  if (touchedSlugs.length > 100) {
    console.warn(`[product-import] revalidated 100 of ${touchedSlugs.length} product pages`);
  }

  return { ok: true as const, created: createdCount, attached, skipped, left };
}

/**
 * Предложение строки. Подключение пишет **только цену и артикул**: имя, описание и
 * свойства чужого паспорта пакет не трогает — иначе один импорт переписывал бы карточку
 * мира, общую двадцати продавцам (решение BB о предложении правки).
 */
async function attachOffer(
  companyId: string,
  productId: string,
  row: ReadRow,
  canPrice: boolean,
): Promise<string> {
  const sku = row.keys.sku;
  if (!row.offer) {
    if (!sku) return "no_price";
    const existing = await prisma.productOffer.findUnique({
      where: { companyId_productId: { companyId, productId } },
      select: { id: true },
    });
    if (!existing) return "no_price";
    const written = await writeSku(existing.id, sku);
    return written ? "attached" : "sku_taken";
  }
  if (!canPrice) return "pricing_forbidden";

  // Режим доступа (слайс EF): файл — такая же дверь к записи предложения, как форма, и
  // обойти им разрешение производителя нельзя. Правку уже выданного предложения не
  // держим: разрешение у продавца есть.
  const already = await prisma.productOffer.findUnique({
    where: { companyId_productId: { companyId, productId } },
    select: { id: true },
  });
  if (!already) {
    const accessProduct = await readAccessProduct(productId);
    if (accessProduct) {
      const view = await readSellerAccess(accessProduct, companyId);
      if (!sellerAccessAllows(view.state)) return "access_denied";
    }
  }

  const data = {
    price: new Prisma.Decimal(row.offer.price),
    currency: row.offer.currency,
    unit: row.offer.unit,
    cashbackPercent: row.offer.cashbackPercent === null ? null : new Prisma.Decimal(row.offer.cashbackPercent),
    taxPercent: row.offer.taxPercent === null ? null : new Prisma.Decimal(row.offer.taxPercent),
    saleRules: row.offer.saleRules,
    onlineUrl: row.offer.onlineUrl,
    // Видимость остатка (слайс EX) пишется **только если названа в файле**: иначе файл с
    // одними ценами тихо раскрывал бы остаток или прятал его (обещание EN «что не
    // названо, не меняется»).
    ...(row.stock ? { stockVisibility: row.stock.visibility, stockLowQty: row.stock.lowQty } : {}),
  };
  try {
    await prisma.productOffer.upsert({
      where: { companyId_productId: { companyId, productId } },
      create: { companyId, productId, sku, ...data },
      update: { ...data, ...(sku ? { sku } : {}) },
    });
    // Жёсткий фильтр по странам (слайс EG) считается и здесь: страны пачкой не задаются,
    // но запрет производителя относится и к предложению, пришедшему файлом — иначе
    // правило обходится массовой загрузкой (дословно разбор «две двери» в EF).
    await applyOfferHold(productId, companyId);
    // И лицензия на ограниченную группу (слайс EH): правило обходилось бы файлом.
    await applyLicenseHold(productId, companyId);
    return "attached";
  } catch (err) {
    // Артикул уникален у продавца: один и тот же номер на двух позициях — ошибка
    // номенклатуры, и говорим это строкой, а не роняем пакет.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return "sku_taken";
    throw err;
  }
}

async function writeSku(offerId: string, sku: string): Promise<boolean> {
  try {
    await prisma.productOffer.update({ where: { id: offerId }, data: { sku } });
    return true;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return false;
    throw err;
  }
}
