/**
 * Запись согласия на права при загрузке (ТЗ ядра 12.7, слайс EK).
 *
 * Согласие пишется на **сам файл**, а не на форму объекта: кадры приходят раньше записи
 * (мини-паспорт DN грузит их до объявления, мастер DK — до паспорта). Сбой записи
 * загрузку не роняет: файл уже на диске, а отказ после записи файла оставил бы человека
 * без кадра и без объяснения (прецеденты `ensureCase` AN и `logCompanyAction` BE).
 */
import type { MediaAssetKind, MediaAssetSurface } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { MEDIA_CONSENT_VERSION } from "./rights";

export async function registerMediaAsset(input: {
  path: string;
  kind: MediaAssetKind;
  surface: MediaAssetSurface;
  userId?: string | null;
  companyId?: string | null;
  bytes?: number | null;
}): Promise<void> {
  try {
    await prisma.mediaAsset.upsert({
      where: { path: input.path },
      create: {
        path: input.path,
        kind: input.kind,
        surface: input.surface,
        uploaderUserId: input.userId ?? null,
        companyId: input.companyId ?? null,
        bytes: input.bytes ?? null,
        consentVersion: MEDIA_CONSENT_VERSION,
      },
      // Имя файла придумываем мы, так что повтор пути невозможен; строка остаётся на
      // случай перезаписи файла тем же именем — согласие тогда свежее.
      update: { consentVersion: MEDIA_CONSENT_VERSION, consentAt: new Date() },
    });
  } catch (error) {
    console.error("media_asset_register_failed", input.path, error);
  }
}
