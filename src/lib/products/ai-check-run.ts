/**
 * ИИ-проверка паспорта: работа с базой (слайс DQ). Отдельно от правил `ai-check.ts`,
 * потому что дверей две — кнопка «Проверить» в редакторе и сама публикация, — и правило
 * «платим только за изменившийся вход» должно быть одно на обе (иначе проверил и
 * опубликовал стоило бы два вызова вместо одного).
 */
import type { Prisma, Product } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { asMaterials, asSupplyChain } from "@/lib/products/origin";
import { cleanAttributes } from "@/lib/products/rules";
import { firstPhotoUrl } from "@/lib/products/read";
import {
  DAILY_AI_CHECKS,
  aiCheckHash,
  cacheUsable,
  readStoredFindings,
  runProductAiCheck,
  type AiCheckOutcome,
  type AiCheckSubject,
  type AiFinding,
  type AiVerdict,
} from "@/lib/products/ai-check";

const ORIGIN = process.env.PUBLIC_ORIGIN ?? "https://trientes.org";

export type StoredCheck = {
  verdict: AiVerdict;
  findings: AiFinding[];
  note: string | null;
  checkedAt: Date;
  /** Сошёлся ли отпечаток с нынешними полями: нет — проверка устарела (приём DL). */
  fresh: boolean;
};

type ProductFields = Pick<
  Product,
  | "id"
  | "name"
  | "kind"
  | "category"
  | "brand"
  | "description"
  | "usage"
  | "ingredients"
  | "attributes"
  | "photos"
  | "language"
  | "restrictions"
  | "originCountry"
  | "materials"
  | "supplyChain"
>;

export function subjectOf(product: ProductFields): AiCheckSubject {
  const photos = Array.isArray(product.photos) ? product.photos : [];
  const urls: string[] = [];
  for (const row of photos) {
    const url = firstPhotoUrl([row]);
    if (url) urls.push(url);
  }
  return {
    name: product.name,
    kind: product.kind,
    category: product.category,
    brand: product.brand,
    description: product.description,
    usage: product.usage,
    ingredients: product.ingredients,
    attributes: cleanAttributes(product.attributes),
    photoUrls: urls,
    language: product.language,
    restrictions: product.restrictions,
    // Происхождение (слайс FE): правка этих полей меняет отпечаток, то есть делает
    // прежний исход устаревшим — так и должно быть, замечание относилось к другому
    // происхождению.
    originCountry: product.originCountry,
    materials: asMaterials(product.materials).map((m) => ({
      material: m.material,
      country: m.country,
      supplier: m.supplier,
    })),
    supplyChain: asSupplyChain(product.supplyChain).map((s) => ({
      stage: s.stage,
      country: s.country,
      company: s.company,
    })),
  };
}

/** Что показать в редакторе: последняя проверка и устарела ли она. */
export async function readStoredCheck(product: ProductFields, locale: string): Promise<StoredCheck | null> {
  const row = await prisma.productAiCheck.findUnique({ where: { productId: product.id } });
  if (!row) return null;
  return {
    verdict: row.verdict,
    findings: readStoredFindings(row.findings),
    note: row.note,
    checkedAt: row.checkedAt,
    fresh: row.inputHash === aiCheckHash(subjectOf(product), locale),
  };
}

async function save(
  productId: string,
  hash: string,
  locale: string,
  outcome: AiCheckOutcome,
  userId: string | null,
): Promise<void> {
  const data = {
    inputHash: hash,
    verdict: outcome.verdict,
    findings: outcome.findings as unknown as Prisma.InputJsonValue,
    note: outcome.note,
    model: outcome.model,
    locale,
    checkedById: userId,
    checkedAt: new Date(),
  };
  await prisma.productAiCheck.upsert({
    where: { productId },
    update: data,
    create: { productId, ...data },
  });
}

/**
 * Проверка с кэшем. Сошёлся отпечаток — отдаём записанное, ничего не спрашивая и ничего
 * не тратя; иначе спрашиваем службы и пишем строку. Суточный предел выбран — исход
 * `UNCHECKED` с причиной: дверь не запираем (правило AR), но и платный вызов не делаем.
 */
export async function ensureAiCheck(input: {
  product: ProductFields;
  locale: string;
  userId: string | null;
  /** Сколько проверок это предприятие уже сделало за сутки (считает вызывающий). */
  usedToday?: number;
  force?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ outcome: AiCheckOutcome; cached: boolean }> {
  const subject = subjectOf(input.product);
  const hash = aiCheckHash(subject, input.locale);
  const existing = await prisma.productAiCheck.findUnique({ where: { productId: input.product.id } });
  // Кэшируется только **ответ**. «Не проверено» ответом не является: служба молчала,
  // ключа не было или был выбран предел — и повтор обязан спросить заново, иначе кнопка
  // «Проверить снова» на неизменённых полях не делала бы ничего вовсе (живой прогон DQ).
  const usable = existing && existing.inputHash === hash && cacheUsable(existing.verdict);
  if (!input.force && usable && existing) {
    return {
      cached: true,
      outcome: {
        verdict: existing.verdict,
        findings: readStoredFindings(existing.findings),
        note: existing.note,
        model: existing.model,
      },
    };
  }

  if ((input.usedToday ?? 0) >= DAILY_AI_CHECKS) {
    const outcome: AiCheckOutcome = {
      verdict: "UNCHECKED",
      findings: [],
      note: "daily_limit",
      model: "none",
    };
    await save(input.product.id, hash, input.locale, outcome, input.userId);
    return { outcome, cached: false };
  }

  const outcome = await runProductAiCheck({
    subject,
    locale: input.locale,
    origin: ORIGIN,
    fetchImpl: input.fetchImpl,
  });
  await save(input.product.id, hash, input.locale, outcome, input.userId);
  return { outcome, cached: false };
}
