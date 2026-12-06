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
  if (editKind(parent, company) !== "direct") return fail("forbidden");
  // Цепочка означала бы переключатель, ведущий в переключатель (запрет цепочек, BB).
  if (parent.parentId) return fail("parent_is_variant");

  const checked = checkVariantValues({
    axes: axesOf(variants),
    existing: variants,
    values: cleanValues(input.values),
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

  const name = variantName(parent.name, checked.values);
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
      kind: parent.kind,
      category: parent.category,
      language: parent.language,
      rubricId: parent.rubricId,
      rubricStyleIds: parent.rubricStyleIds,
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
  if (editKind(family.parent, company) !== "direct") return fail("forbidden");

  const checked = checkVariantValues({
    axes: axesOf(family.variants.filter((v) => v.id !== variantId)),
    existing: family.variants,
    values: cleanValues(values),
    selfId: variantId,
  });
  if (!checked.ok) return fail(checked.reason);

  const before = parseVariantValues(variant.variantValues);
  const name = variantName(family.parent.name, checked.values);
  await prisma.product.update({
    where: { id: variantId },
    data: { variantValues: checked.values as never, name },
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
