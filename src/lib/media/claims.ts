/**
 * Жалоба правообладателя на материал (ТЗ ядра 12.7, слайс EK).
 *
 * «Спорный материал скрывается до решения» — так в ТЗ, и это **сознательный отход** от
 * AQ («снять точку по одной жалобе нельзя») и DM («скрытие отзыва по слову
 * заинтересованной стороны было бы цензурой»). Права на медиа отличаются тем, что
 * держать чужой материал — риск самой платформы, а цена ошибки несимметрична: неверное
 * скрытие стоит одного снимка на срок до трёх рабочих дней и обратимо, неверное
 * удержание — продолжающееся нарушение чужого права нашими руками.
 *
 * Поэтому охранников четыре, и каждый бьёт по своему пути: заявление с именем, связью,
 * доводом и подписью; капча анонимному (AR); суточный потолок; и «уже скрытый материал
 * второй жалобы не принимает».
 */
import { prisma } from "@/lib/prisma";
import { ensureCase } from "@/lib/cases/ensure";
import { appendCaseEvent } from "@/lib/cases/journal";
import { raiseAndNotify } from "@/lib/cases/admin-notify";
import { reporterIpHash } from "@/lib/points/report-rules";
import { notifyMediaClaim } from "./notify";
import { findMediaRefs, hideMediaRefs, restoreMediaRefs, type RemovedRef } from "./refs";
import { quarantineFile, restoreQuarantinedFile, mediaFilePath } from "./quarantine";
import { CLAIMS_PER_IP_PER_DAY, parseClaimInput, type ClaimReject } from "./rights";
import { stat } from "node:fs/promises";

export type SubmitReject = ClaimReject | "already_held" | "too_soon" | "too_many";

export type SubmitResult =
  | { ok: true; claimId: string; refs: number }
  | { ok: false; reason: SubmitReject };

const DAY_MS = 24 * 60 * 60 * 1000;

async function fileExists(path: string): Promise<boolean> {
  const file = mediaFilePath(path);
  if (!file) return false;
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

export async function submitMediaClaim(input: {
  path?: unknown;
  name?: unknown;
  email?: unknown;
  org?: unknown;
  basis?: unknown;
  statement?: unknown;
  signature?: unknown;
  declaration?: unknown;
  ip: string;
  userId?: string | null;
}): Promise<SubmitResult> {
  const parsed = parseClaimInput(input);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const value = parsed.value;

  const asset = await prisma.mediaAsset.findUnique({ where: { path: value.path } });
  // Уже скрытый материал второй жалобы не принимает: иначе одну картинку можно засыпать
  // жалобами, а делать по ним всё равно нечего — она уже снята.
  if (asset?.heldAt) return { ok: false, reason: "already_held" };
  const open = await prisma.mediaClaim.findFirst({
    where: { path: value.path, status: "HELD" },
    select: { id: true },
  });
  if (open) return { ok: false, reason: "already_held" };

  const ipHash = reporterIpHash(input.ip);
  const since = new Date(Date.now() - DAY_MS);
  const samePath = await prisma.mediaClaim.findFirst({
    where: { path: value.path, reporterIpHash: ipHash, createdAt: { gte: since } },
    select: { id: true },
  });
  if (samePath) return { ok: false, reason: "too_soon" };
  const perIp = await prisma.mediaClaim.count({
    where: { reporterIpHash: ipHash, createdAt: { gte: since } },
  });
  if (perIp >= CLAIMS_PER_IP_PER_DAY) return { ok: false, reason: "too_many" };

  const refs = await findMediaRefs(value.path);
  // Ни ссылок, ни записи в реестре, ни файла на диске — материала у нас нет вовсе, и
  // скрывать нечего. «Не узнаём этот адрес» честнее принятой жалобы ни о чём.
  if (refs.length === 0 && !asset && !(await fileExists(value.path))) {
    return { ok: false, reason: "path_unknown" };
  }

  const claim = await prisma.mediaClaim.create({
    data: {
      path: value.path,
      assetId: asset?.id ?? null,
      claimantName: value.claimantName,
      claimantEmail: value.claimantEmail,
      claimantOrg: value.claimantOrg,
      basis: value.basis,
      statement: value.statement,
      signature: value.signature,
      reporterIpHash: ipHash,
      reporterUserId: input.userId ?? null,
      status: "HELD",
      heldAt: new Date(),
    },
  });

  await hideMediaRefs(value.path, refs);
  const quarantinePath = await quarantineFile(value.path, claim.id);
  await prisma.mediaClaim.update({
    where: { id: claim.id },
    data: { removed: refs as never, quarantinePath },
  });
  if (asset) {
    await prisma.mediaAsset.update({ where: { id: asset.id }, data: { heldAt: new Date() } });
  }

  // Дело: объект — сама жалоба (у одного материала бывает несколько жалоб во времени,
  // и дело принадлежит жалобе — приём `PRODUCT_CLAIM`). Заявитель дела — **загрузивший**,
  // с ним и ведётся разговор; у материала, загруженного до слайса, его нет, и это честно
  // (прецедент бесхозного паспорта BB).
  const caseId = await ensureCase({
    subjectType: "MEDIA_CLAIM",
    subjectId: claim.id,
    title: `Media rights: ${value.path.slice(value.path.lastIndexOf("/") + 1)}`,
    applicantUserId: asset?.uploaderUserId ?? null,
  });
  if (caseId) {
    await appendCaseEvent({
      caseId,
      kind: "MEDIA_HELD",
      actorSide: "SYSTEM",
      payload: { basis: value.basis, refs: refs.length },
    });
    const staff = await prisma.user.findMany({
      where: {
        OR: [
          { role: { in: ["OWNER", "ADMIN"] } },
          {
            role: "STAFF",
            staffMember: { is: { revokedAt: null } },
            staffGrants: { some: { queue: "mediaClaims" } },
          },
        ],
      },
      select: { id: true },
    });
    for (const s of staff) {
      await raiseAndNotify({
        userId: s.id,
        caseId,
        kind: "MEDIA_CLAIMED",
        title: `Rights claim on media: ${value.path}`,
      });
    }
    // Загрузивший узнаёт **сразу** и отвечает в нитке дела: его ответ материал сам не
    // возвращает, решает человек.
    if (asset?.uploaderUserId) {
      await notifyMediaClaim({
        kind: "held",
        userId: asset.uploaderUserId,
        path: value.path,
        urlPath: `/cabinet/cases/${caseId}`,
      });
    }
  }

  return { ok: true, claimId: claim.id, refs: refs.length };
}

export type DecideResult = { ok: true } | { ok: false; reason: string };

function snapshot(raw: unknown): RemovedRef[] {
  return Array.isArray(raw) ? (raw as RemovedRef[]) : [];
}

/**
 * Жалоба подтверждена: материал остаётся скрытым. Файл **не стираем** — решение бывает
 * оспорено, а стёртый файл не вернуть (решение слайса).
 */
export async function upholdMediaClaim(claimId: string, reason: string): Promise<DecideResult> {
  const claim = await prisma.mediaClaim.findUnique({ where: { id: claimId } });
  if (!claim) return { ok: false, reason: "not_found" };
  if (claim.status !== "HELD") return { ok: false, reason: "not_pending" };
  await prisma.mediaClaim.update({
    where: { id: claimId },
    data: { status: "UPHELD", decidedAt: new Date(), decisionReason: reason },
  });

  // Исход загрузивший обязан узнать: материал остался скрытым, и причина — это то
  // единственное, что он может прочесть (заявителю жалобы мы не пишем вовсе).
  const asset = claim.assetId
    ? await prisma.mediaAsset.findUnique({
        where: { id: claim.assetId },
        select: { uploaderUserId: true },
      })
    : null;
  if (asset?.uploaderUserId) {
    await notifyMediaClaim({
      kind: "upheld",
      userId: asset.uploaderUserId,
      path: claim.path,
      reason,
    });
  }
  return { ok: true };
}

/** Жалоба не подтвердилась: ссылки и файл возвращаются на место. */
export async function rejectMediaClaim(claimId: string, reason: string): Promise<DecideResult> {
  const claim = await prisma.mediaClaim.findUnique({ where: { id: claimId } });
  if (!claim) return { ok: false, reason: "not_found" };
  if (claim.status !== "HELD") return { ok: false, reason: "not_pending" };

  if (claim.quarantinePath) await restoreQuarantinedFile(claim.path, claim.quarantinePath);
  await restoreMediaRefs(claim.path, snapshot(claim.removed));
  if (claim.assetId) {
    await prisma.mediaAsset.update({ where: { id: claim.assetId }, data: { heldAt: null } }).catch(() => {});
  }
  await prisma.mediaClaim.update({
    where: { id: claimId },
    data: { status: "REJECTED", decidedAt: new Date(), decisionReason: reason, quarantinePath: null },
  });

  const asset = claim.assetId
    ? await prisma.mediaAsset.findUnique({
        where: { id: claim.assetId },
        select: { uploaderUserId: true },
      })
    : null;
  if (asset?.uploaderUserId) {
    await notifyMediaClaim({ kind: "restored", userId: asset.uploaderUserId, path: claim.path });
  }
  return { ok: true };
}
