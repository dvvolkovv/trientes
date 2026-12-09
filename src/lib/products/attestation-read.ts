/**
 * Чтение подтверждений экспертов (слайс FD). Выборки — ускорение чистых правил из
 * `attestation.ts`, а не второе правило: состояние считает одна функция, и бейдж
 * покупателю не разойдётся со списком у стюарда (урок BX о двух сборках одной витрины).
 */
import { prisma } from "@/lib/prisma";
import { PUBLIC_COMPANY } from "@/lib/company-visibility";
import { PRODUCT_BLOCKS, type ProductBlock, isProductBlock } from "@/lib/products/blocks";
import { blockSnapshot } from "@/lib/products/approval";
import {
  attestationHash,
  isExpertCompany,
  attestationState,
  isLiveState,
  isPublicState,
  type AttestationState,
} from "@/lib/products/attestation";

export type AttestationProduct = {
  id: string;
  slug: string;
  name: string;
  ownerCompanyId: string | null;
  createdByCompanyId: string | null;
  publishedAt: Date | null;
} & Record<string, unknown>;

export async function readAttestationProduct(productId: string): Promise<AttestationProduct | null> {
  const row = await prisma.product.findUnique({ where: { id: productId } });
  return row as AttestationProduct | null;
}

export type AttestationView = {
  id: string;
  block: ProductBlock;
  state: AttestationState;
  expert: {
    id: string;
    name: string;
    logoUrl: string | null;
    kind: string | null;
    scope: string | null;
  };
  requestedByCompanyId: string;
  note: string | null;
  scope: string | null;
  docNumber: string | null;
  docUrl: string | null;
  issuedAt: Date | null;
  expiresAt: Date | null;
  declineReason: string | null;
  revokeReason: string | null;
};

const SELECT = {
  id: true,
  block: true,
  status: true,
  note: true,
  scope: true,
  docNumber: true,
  docUrl: true,
  issuedAt: true,
  expiresAt: true,
  snapshotHash: true,
  declineReason: true,
  revokedAt: true,
  revokeReason: true,
  requestedByCompanyId: true,
  expertCompany: {
    select: {
      id: true,
      displayName: true,
      legalName: true,
      logoUrl: true,
      expertKind: true,
      expertScope: true,
      // Жив ли признак эксперта: снятый гасит подпись при чтении (правило AS).
      kybStatus: true,
      status: true,
      suspendedAt: true,
      deletedAt: true,
    },
  },
} as const;

/** Хэши всех блоков паспорта сейчас: по ним видно, правили ли блок после подписи. */
export function currentHashes(product: AttestationProduct): Record<string, string> {
  const out: Record<string, string> = {};
  for (const block of PRODUCT_BLOCKS) {
    out[block] = attestationHash({
      productId: product.id,
      block,
      snapshot: blockSnapshot(product as Record<string, unknown>, block),
    });
  }
  return out;
}

/**
 * Подтверждения паспорта со состояниями. Берёт **идентификатор**, а не готовую строку
 * паспорта, и читает её сам — и это не лишний запрос, а единственный источник хэша.
 * Страницы выбирают поля паспорта явным `select`, и снимок блока, собранный из такой
 * строки, не сошёлся бы со снимком, который подписывал эксперт: все подтверждения разом
 * читались бы как устаревшие, а новое поле блока ломало бы их молча. У значения один
 * автор (правило BI).
 */
export async function readProductAttestations(
  productId: string,
  now: Date = new Date(),
): Promise<AttestationView[]> {
  const product = await readAttestationProduct(productId);
  if (!product) return [];
  const rows = await prisma.productAttestation.findMany({
    where: { productId: product.id },
    orderBy: [{ issuedAt: "desc" }, { createdAt: "desc" }],
    select: SELECT,
    take: 100,
  });
  const hashes = currentHashes(product);
  return rows
    .filter((r) => isProductBlock(r.block))
    .map((r) => ({
      id: r.id,
      block: r.block as ProductBlock,
      state: attestationState(
        { status: r.status, snapshotHash: r.snapshotHash, expiresAt: r.expiresAt, revokedAt: r.revokedAt },
        hashes[r.block] ?? null,
        now,
        isExpertCompany(r.expertCompany),
      ),
      expert: {
        id: r.expertCompany.id,
        name: r.expertCompany.displayName || r.expertCompany.legalName,
        logoUrl: r.expertCompany.logoUrl,
        kind: r.expertCompany.expertKind,
        scope: r.expertCompany.expertScope,
      },
      requestedByCompanyId: r.requestedByCompanyId,
      note: r.note,
      scope: r.scope,
      docNumber: r.docNumber,
      docUrl: r.docUrl,
      issuedAt: r.issuedAt,
      expiresAt: r.expiresAt,
      declineReason: r.declineReason,
      revokeReason: r.revokeReason,
    }));
}

/** Что показывается покупателю: живое, истёкшее и устаревшее с пометкой. */
export function publicAttestations(rows: readonly AttestationView[]): AttestationView[] {
  return rows.filter((r) => isPublicState(r.state));
}

/** Сколько живых подтверждений — столько и считает L4. */
export function liveCount(rows: readonly AttestationView[]): number {
  return rows.filter((r) => isLiveState(r.state)).length;
}

/**
 * Число живых подтверждений по одному идентификатору паспорта — для дверей, которым
 * нужен только уровень (проверка перед публикацией DH).
 */
export async function liveAttestationCount(productId: string, now: Date = new Date()): Promise<number> {
  return liveCount(await readProductAttestations(productId, now));
}

/** Заявки и подписи, которые видит сам эксперт в своём кабинете. */
export async function readExpertQueue(expertCompanyId: string, now: Date = new Date()) {
  const rows = await prisma.productAttestation.findMany({
    where: { expertCompanyId },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 200,
    select: {
      ...SELECT,
      product: {
        select: {
          id: true,
          slug: true,
          name: true,
          brand: true,
          publishedAt: true,
          ownerCompanyId: true,
          createdByCompanyId: true,
        },
      },
      requestedByCompany: { select: { id: true, displayName: true, legalName: true } },
    },
  });
  // Хэш считается по самому паспорту, поэтому строки группируются по нему: один запрос на
  // паспорт вместо запроса на строку (дефект производительности AD).
  const ids = [...new Set(rows.map((r) => r.product.id))];
  const products = await prisma.product.findMany({ where: { id: { in: ids } } });
  const hashes = new Map<string, Record<string, string>>();
  for (const p of products) hashes.set(p.id, currentHashes(p as AttestationProduct));
  return rows.map((r) => ({
    id: r.id,
    block: r.block,
    state: attestationState(
      { status: r.status, snapshotHash: r.snapshotHash, expiresAt: r.expiresAt, revokedAt: r.revokedAt },
      hashes.get(r.product.id)?.[r.block] ?? null,
      now,
      isExpertCompany(r.expertCompany),
    ),
    product: {
      id: r.product.id,
      slug: r.product.slug,
      name: r.product.name,
      brand: r.product.brand,
    },
    asker: r.requestedByCompany.displayName || r.requestedByCompany.legalName,
    note: r.note,
    scope: r.scope,
    docNumber: r.docNumber,
    docUrl: r.docUrl,
    issuedAt: r.issuedAt,
    expiresAt: r.expiresAt,
    declineReason: r.declineReason,
    revokeReason: r.revokeReason,
  }));
}

/**
 * Поиск эксперта по названию. Опознаём по тому, что ищет человек глазами, — названию; и
 * только среди предприятий с живым признаком: предложить в списке того, кому действие
 * всё равно откажет, значило бы завести обманку (правило BI).
 */
export async function searchExperts(query: string, excludeCompanyId: string | null) {
  const q = query.trim();
  if (q.length < 2) return [];
  return prisma.company.findMany({
    where: {
      ...PUBLIC_COMPANY,
      kybStatus: "APPROVED",
      expertKind: { not: null },
      ...(excludeCompanyId ? { id: { not: excludeCompanyId } } : {}),
      OR: [
        { displayName: { contains: q, mode: "insensitive" } },
        { legalName: { contains: q, mode: "insensitive" } },
      ],
    },
    orderBy: { displayName: "asc" },
    take: 20,
    select: { id: true, displayName: true, legalName: true, logoUrl: true, expertKind: true, expertScope: true },
  });
}
