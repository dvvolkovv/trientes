/**
 * Картинки товара с ИИ: работа с базой (слайс GL).
 *
 * **Счёт в Postgres, а не в Redis** (решение владельца): «открытая дверь — открытый
 * кошелёк». Redis у нас — кэш, который мы сознательно переживаем («нет Redis — дверь не
 * запираем», правило AR), и считать им деньги значило бы, что его потеря открывает
 * кошелёк настежь. Поэтому строка `PENDING` заводится **до** вызова Google и в одной
 * транзакции с подсчётом: двойной клик сериализуется на локе и второе нажатие видит
 * первое.
 */
import { join } from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { canWrite, editorCompany, passportMembership } from "@/lib/products/editor-company";
import { editKind } from "@/lib/products/rules";
import {
  IMAGE_CHAIN_MAX,
  IMAGE_MONTH_BUDGET_USD,
  IMAGE_PER_DAY,
  chainDepthOk,
  isOwnCompanyPhoto,
  priceOf,
} from "@/lib/products/image-rules";

/**
 * Лок на время транзакции. Ключ — константа: месячный потолок глобален, значит
 * блокировать надо то, что считаем, а не строку предприятия. Очередь на десяток
 * картинок в минуту — ничто.
 */
const LOCK_KEY = 7_242_001;

export function draftRoot(): string {
  return process.env.PRODUCT_IMAGE_DRAFT_ROOT ?? join(process.cwd(), ".private-uploads", "product-images");
}

export function draftDir(jobId: string): string {
  return join(draftRoot(), jobId);
}

export function draftUrl(jobId: string, name: string): string {
  return `/api/product-image/${jobId}/${name}`;
}

export function productMediaRoot(): string {
  return process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products");
}

/** Файл кадра паспорта на диске — только свой, и имя проверено (`isOwnCompanyPhoto`). */
export function photoFilePath(url: string, companyId: string): string | null {
  if (!isOwnCompanyPhoto(url, companyId)) return null;
  return join(productMediaRoot(), companyId, url.slice(url.lastIndexOf("/") + 1));
}

export type ImageUsage = {
  usedToday: number;
  remainingToday: number;
  monthUsd: number;
  budgetLeftUsd: number;
};

/**
 * Сколько уже истрачено. Сутки — скользящие (как у озвучки DL), месяц — календарный UTC
 * (так считает счёт чужой службы). `REFUSED` и `FAILED` слот **возвращают**: ничего не
 * нарисовано, и первый сорвавшийся вызов не должен съедать попытку человека.
 */
export async function imageUsage(companyId: string): Promise<ImageUsage> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const [usedToday, month] = await Promise.all([
    prisma.productImageJob.count({
      where: { companyId, createdAt: { gte: since }, status: { notIn: ["REFUSED", "FAILED"] } },
    }),
    prisma.productImageJob.aggregate({
      _sum: { priceUsd: true },
      where: { createdAt: { gte: monthStart } },
    }),
  ]);
  const monthUsd = Number(month._sum.priceUsd ?? 0);
  return {
    usedToday,
    remainingToday: Math.max(0, IMAGE_PER_DAY - usedToday),
    monthUsd,
    budgetLeftUsd: Math.max(0, IMAGE_MONTH_BUDGET_USD - monthUsd),
  };
}

export type CreateJobInput = {
  companyId: string;
  productId: string;
  actorUserId: string;
  instruction: string;
  spokenLanguage: string | null;
  sourceUrl: string | null;
  chainRootUrl: string | null;
  parentId: string | null;
  depth: number;
  textModel: string;
  imageModel: string;
};

export type CreateJobResult =
  | { ok: true; jobId: string; remainingToday: number }
  | { ok: false; reason: "image_daily_limit" | "image_budget_limit" | "chain_too_long" };

/**
 * Завести задание. Всё в одной транзакции: лок → счёт суток предприятия → счёт месяца
 * платформы → запись с **резервом** цены. Резерв считает худший случай (три шага): пока
 * работа идёт, параллельное нажатие обязано видеть её расход, иначе потолок обманывается
 * очередью.
 */
export async function createImageJob(input: CreateJobInput): Promise<CreateJobResult> {
  if (!chainDepthOk(input.depth)) return { ok: false, reason: "chain_too_long" };
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${LOCK_KEY})`;

    const usedToday = await tx.productImageJob.count({
      where: {
        companyId: input.companyId,
        createdAt: { gte: since },
        status: { notIn: ["REFUSED", "FAILED"] },
      },
    });
    if (usedToday >= IMAGE_PER_DAY) return { ok: false, reason: "image_daily_limit" as const };

    const month = await tx.productImageJob.aggregate({
      _sum: { priceUsd: true },
      where: { createdAt: { gte: monthStart } },
    });
    const reserve = priceOf("reserve");
    if (Number(month._sum.priceUsd ?? 0) + reserve > IMAGE_MONTH_BUDGET_USD) {
      return { ok: false, reason: "image_budget_limit" as const };
    }

    const job = await tx.productImageJob.create({
      data: {
        companyId: input.companyId,
        productId: input.productId,
        actorUserId: input.actorUserId,
        parentId: input.parentId,
        instruction: input.instruction,
        spokenLanguage: input.spokenLanguage,
        sourceUrl: input.sourceUrl,
        chainRootUrl: input.chainRootUrl,
        textModel: input.textModel,
        imageModel: input.imageModel,
        priceUsd: new Prisma.Decimal(reserve.toFixed(6)),
      },
      select: { id: true },
    });
    return {
      ok: true as const,
      jobId: job.id,
      remainingToday: Math.max(0, IMAGE_PER_DAY - usedToday - 1),
    };
  });
}

/** Итог задания: цена по факту сделанных шагов, а не резерв. */
export async function finishImageJob(
  jobId: string,
  data: Prisma.ProductImageJobUpdateInput & { priceUsdNumber?: number },
): Promise<void> {
  const { priceUsdNumber, ...rest } = data;
  await prisma.productImageJob.update({
    where: { id: jobId },
    data: {
      ...rest,
      ...(priceUsdNumber === undefined
        ? {}
        : { priceUsd: new Prisma.Decimal(priceUsdNumber.toFixed(6)) }),
      finishedAt: new Date(),
    },
  });
}

export async function failImageJob(jobId: string, reason: string, spentUsd: number): Promise<void> {
  await finishImageJob(jobId, {
    status: "FAILED",
    failReason: reason,
    priceUsdNumber: spentUsd,
  });
}

/**
 * Калитка — та же, что у озвучки (DL, починка FX): право на раздел «Товары», паспорт
 * свой или участие с блоком «Медиа», черновик работает, снятый надзором и слитый — нет.
 * Своя копия правила разошлась бы с первой (болезнь AU).
 */
export async function imageGate(companyId: string, productId: string) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { error: "unauth" as const };

  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "products")) return { error: "forbidden" as const };

  const product = await prisma.product.findFirst({
    where: { id: productId, deletedAt: null, suspendedAt: null, mergedIntoId: null },
    select: {
      id: true,
      name: true,
      slug: true,
      description: true,
      language: true,
      photos: true,
      ownerCompanyId: true,
      createdByCompanyId: true,
      publishedAt: true,
      suspendedAt: true,
      mergedIntoId: true,
      deletedAt: true,
    },
  });
  if (!product) return { error: "not_found" as const };

  const membership = await passportMembership(productId, gate?.id ?? null);
  const kind = editKind(product, gate, membership);
  if (kind === "forbidden" || kind === "revision") return { error: "forbidden" as const };
  if (kind === "member" && !(membership?.blocks ?? []).includes("media")) {
    return { error: "blocks_forbidden" as const };
  }
  return { userId, product };
}

/** Член предприятия вообще (для приватной отдачи черновика — это чтение, а не правка). */
export async function canSeeDraftJob(jobId: string, userId: string) {
  const job = await prisma.productImageJob.findUnique({
    where: { id: jobId },
    select: { id: true, companyId: true, resultName: true },
  });
  if (!job) return null;
  const gate = await editorCompany(job.companyId, userId);
  if (!canWrite(gate, "products")) return null;
  return job;
}

/**
 * Метка «ИИ» у кадров паспорта (решение 6 владельца).
 *
 * Флаг ставит **сервер по журналу**, а не клиент: список адресов сверяется со своей же
 * таблицей заданий. Поэтому снять его нечем (мы перезаписываем поле), и поставить ложно
 * чужому кадру тоже — адрес обязан быть в таблице.
 */
export async function markAiPhotos(rows: unknown): Promise<unknown> {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const urls = rows
    .map((r) => (r as { url?: unknown } | null)?.url)
    .filter((u): u is string => typeof u === "string");
  if (urls.length === 0) return rows;
  const made = await prisma.productImageJob.findMany({
    where: { savedUrl: { in: urls } },
    select: { savedUrl: true },
  });
  const ai = new Set(made.map((m) => m.savedUrl).filter((u): u is string => Boolean(u)));
  return rows.map((row) => {
    const r = { ...((row ?? {}) as Record<string, unknown>) };
    const url = typeof r.url === "string" ? r.url : null;
    // Клиентский флаг не читаем вовсе: он тут не источник (правило BI).
    delete r.ai;
    if (url && ai.has(url)) r.ai = true;
    return r;
  });
}

export { IMAGE_CHAIN_MAX, IMAGE_PER_DAY };
