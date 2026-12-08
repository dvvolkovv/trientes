"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { slugCandidates, slugify } from "@/lib/slugify";
import { parseGtin } from "@/lib/products/gtin";
import { editorCompany } from "@/lib/products/editor-company";
import { logCompanyAction } from "@/lib/company-team/journal";
import { DAILY_PRODUCTS, editKind, withinDailyLimit } from "@/lib/products/rules";
import { PUBLISH_CONSENT_VERSION } from "@/lib/products/publish";
import {
  axesOf,
  checkVariantValues,
  parseVariantValues,
  variantName,
  type VariantValue,
} from "@/lib/products/variants";
import { FORMAT_AXIS, FORMAT_ORDER, formatOf, isProductFormat, kindForFormat, offersFormats } from "@/lib/products/formats";
import { readRubricFormats } from "@/lib/rubrics/attach";
import { variantValueWords } from "@/lib/products/format-words";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

async function freeSlug(name: string): Promise<string> {
  const base = slugify(name, "product");
  for (const candidate of slugCandidates(base, 6)) {
    const taken = await prisma.product.findUnique({ where: { slug: candidate }, select: { id: true } });
    if (!taken) return candidate;
  }
  return `${base}-${Math.random().toString(36).slice(2, 6)}`;
}

function cleanValues(raw: unknown): VariantValue[] {
  if (!Array.isArray(raw)) return [];
  return (raw as Record<string, unknown>[])
    .filter((r) => r && typeof r.key === "string")
    .map((r) => ({
      key: String(r.key),
      label: typeof r.label === "string" ? r.label : undefined,
      value: typeof r.value === "string" ? r.value : "",
    }));
}

/** Тип позиции, который следует из вида, если вид у варианта есть (слайс DY). */
function formatKindOf(values: readonly VariantValue[]): string | null {
  const format = formatOf(values);
  return format ? kindForFormat(format) : null;
}

/** Модель и её варианты одним запросом: без них ни ось, ни повтор не проверить. */
async function loadFamily(parentId: string) {
  const parent = await prisma.product.findFirst({ where: { id: parentId, deletedAt: null } });
  if (!parent) return null;
  const variants = await prisma.product.findMany({
    where: { parentId, deletedAt: null },
    select: { id: true, variantValues: true },
    orderBy: { createdAt: "asc" },
  });
  return { parent, variants: variants.map((v) => ({ id: v.id, values: parseVariantValues(v.variantValues) })) };
}

/**
 * Завести вариант модели (ТЗ WPP 12.1), слайс DT.
 *
 * Общие поля в строку варианта **не копируются** — они читаются от модели
 * (`inheritProduct`): скопированное описание замерло бы на дне заведения, и правку
 * модели пришлось бы повторять тринадцать раз (разбор AP). Копируются только те
 * колонки, по которым идут отборы каталога: тип, категория и язык.
 *
 * Публикация наследуется: вариант опубликованной модели уходит в облако сразу, с версией
 * согласия модели, а вариант черновика остаётся черновиком и публикуется вместе с ней
 * одной подписью (ТЗ 12.2 говорит это же про пакет).
 */
export async function createProductVariant(
  companyId: string,
  parentId: string,
  input: { values: unknown; gtin?: unknown },
) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const [company, family] = await Promise.all([editorCompany(companyId, userId), loadFamily(parentId)]);
  if (!family) return fail("not_found");
  const { parent, variants } = family;
  // Варианты меняют форму карточки мира, то есть это правка, а не предложение правки:
  // чужому хозяйскому паспорту — отказ вслух.
  if (editKind(parent, company, null) !== "direct") return fail("forbidden");
  // Цепочка означала бы переключатель, ведущий в переключатель (запрет цепочек, BB).
  if (parent.parentId) return fail("parent_is_variant");

  const allowedFormats = await readRubricFormats(parent.rubricId);
  const checked = checkVariantValues({
    axes: axesOf(variants),
    existing: variants,
    values: cleanValues(input.values),
    allowedFormats,
  });
  if (!checked.ok) return fail(checked.reason);

  const gtinRaw = typeof input.gtin === "string" ? input.gtin.trim() : "";
  let gtin: string | null = null;
  if (gtinRaw) {
    gtin = parseGtin(gtinRaw);
    if (!gtin) return fail("gtin_invalid");
    const taken = await prisma.product.findFirst({
      where: { gtin, deletedAt: null },
      select: { slug: true, publishedAt: true },
    });
    if (taken && taken.publishedAt === null) return fail("gtin_taken_draft");
    if (taken) return { ok: false as const, reason: "gtin_taken" as const, slug: taken.slug };
  }

  const madeToday = await prisma.product.count({
    where: { createdByCompanyId: companyId, createdAt: { gte: new Date(Date.now() - 86_400_000) } },
  });
  if (!withinDailyLimit(madeToday, DAILY_PRODUCTS)) return fail("daily_limit");

  const words = await variantValueWords(parent.language);
  const name = variantName(parent.name, checked.values, words);
  const slug = await freeSlug(name);
  const now = new Date();
  const variant = await prisma.product.create({
    data: {
      slug,
      parentId: parent.id,
      variantValues: checked.values as never,
      createdByCompanyId: companyId,
      ownerCompanyId: parent.ownerCompanyId,
      name,
      // Тип позиции у вида свой: из вида следует и шаблон полей, и кнопка покупателя
      // (слайс DY). У обычной оси (размер, объём) тип по-прежнему от модели.
      kind: (formatKindOf(checked.values) ?? parent.kind) as never,
      category: parent.category,
      language: parent.language,
      rubricId: parent.rubricId,
      rubricStyleIds: parent.rubricStyleIds,
      // Политика — свойство вещи, а не её размера: вариант наследует её записью, как
      // категорию и язык (слайс DT), иначе умолчания его предложения пришли бы из
      // цепочки предприятия в обход политики самой модели.
      policyId: parent.policyId,
      policyPreset: parent.policyPreset,
      policyVersion: parent.policyVersion,
      gtin,
      description: "",
      publishedAt: parent.publishedAt,
      publishedById: parent.publishedAt ? userId : null,
      publishConsentVersion: parent.publishedAt ? (parent.publishConsentVersion ?? PUBLISH_CONSENT_VERSION) : null,
    },
    select: { id: true, slug: true, publishedAt: true },
  });

  await prisma.productEdit.create({
    data: {
      productId: variant.id,
      companyId,
      userId,
      field: "variant_created",
      after: { parent: parent.slug, values: checked.values } as never,
    },
  });
  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "PRODUCT_VARIANT_ADDED",
    subject: name,
    meta: { slug: variant.slug, parent: parent.slug },
  });
  revalidatePath("/[locale]/products", "page");
  revalidatePath(`/[locale]/product/${parent.slug}`, "page");
  return { ok: true as const, id: variant.id, slug: variant.slug, published: variant.publishedAt !== null };
}

/**
 * Поправить значения осей варианта. Удаления варианта нет (паспорт не удаляется —
 * правило BB), а опечатка в размере должна правиться: иначе единственный выход —
 * завести второй вариант рядом с неверным.
 */
export async function setVariantValues(companyId: string, variantId: string, values: unknown) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const variant = await prisma.product.findFirst({ where: { id: variantId, deletedAt: null } });
  if (!variant || !variant.parentId) return fail("not_found");
  const [company, family] = await Promise.all([editorCompany(companyId, userId), loadFamily(variant.parentId)]);
  if (!family) return fail("not_found");
  if (editKind(family.parent, company, null) !== "direct") return fail("forbidden");

  const allowedFormats = await readRubricFormats(family.parent.rubricId);
  const checked = checkVariantValues({
    axes: axesOf(family.variants.filter((v) => v.id !== variantId)),
    existing: family.variants,
    values: cleanValues(values),
    selfId: variantId,
    allowedFormats,
  });
  if (!checked.ok) return fail(checked.reason);

  const before = parseVariantValues(variant.variantValues);
  const words = await variantValueWords(family.parent.language);
  const name = variantName(family.parent.name, checked.values, words);
  await prisma.product.update({
    where: { id: variantId },
    data: {
      variantValues: checked.values as never,
      name,
      kind: (formatKindOf(checked.values) ?? family.parent.kind) as never,
    },
  });
  await prisma.productEdit.create({
    data: {
      productId: variantId,
      companyId,
      userId,
      field: "variant_values",
      before: before as never,
      after: checked.values as never,
    },
  });
  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "PRODUCT_VARIANT_UPDATED",
    subject: name,
    meta: { slug: variant.slug },
  });
  revalidatePath(`/[locale]/product/${variant.slug}`, "page");
  revalidatePath(`/[locale]/product/${family.parent.slug}`, "page");
  return { ok: true as const, name };
}

/**
 * Завести виды пачкой (ТЗ конструктора занятий, шаг 4 мастера: «выбор форматов
 * галочками»), слайс DY.
 *
 * Обёртка над `createProductVariant`, а не своя запись: у вида та же проверка осей, тот
 * же суточный потолок, тот же журнал и та же наследуемая публикация — вторая копия
 * разошлась бы с первой (правило BI). Уже заведённый вид пропускается, а не отвергает
 * весь шаг: мастер проходят частями, и второе нажатие не должно ронять работу.
 */
export async function createProductFormats(companyId: string, parentId: string, formats: unknown) {
  const picked = (Array.isArray(formats) ? formats : []).filter(isProductFormat);
  if (picked.length === 0) return fail("formats_required");
  const parent = await prisma.product.findFirst({
    where: { id: parentId, deletedAt: null },
    select: { rubricId: true },
  });
  if (!parent) return fail("not_found");
  const allowed = await readRubricFormats(parent.rubricId);
  // Направление с одним разрешённым видом оси не получает: переключатель с одной
  // кнопкой — обманка (правило BI), а паспорт сам и есть этот вид.
  if (!offersFormats(allowed)) return fail("formats_single");

  const created: string[] = [];
  for (const format of FORMAT_ORDER.filter((f) => picked.includes(f))) {
    const made = await createProductVariant(companyId, parentId, {
      values: [{ key: FORMAT_AXIS, value: format }],
    });
    if (made.ok) {
      created.push(format);
      continue;
    }
    if (made.reason === "variant_duplicate") continue;
    return made;
  }
  return { ok: true as const, created };
}

/**
 * Виды, уже заведённые у модели (слайс DY) — мастеру, чтобы показать ссылки во «вкладки».
 * Чтение, а не запись, но дверью служит то же право на паспорт: состав видов — часть
 * карточки мира, и чужому её список незачем.
 */
export async function listProductFormats(companyId: string, parentId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const [company, family] = await Promise.all([editorCompany(companyId, userId), loadFamily(parentId)]);
  if (!family) return fail("not_found");
  if (editKind(family.parent, company, null) !== "direct") return fail("forbidden");
  const rows = await prisma.product.findMany({
    where: { parentId, deletedAt: null },
    select: { id: true, slug: true, variantValues: true },
    orderBy: { createdAt: "asc" },
  });
  const out: { format: string; slug: string; id: string }[] = [];
  for (const format of FORMAT_ORDER) {
    const found = rows.find((r) => formatOf(parseVariantValues(r.variantValues)) === format);
    if (found) out.push({ format, slug: found.slug, id: found.id });
  }
  return { ok: true as const, rows: out };
}
