"use server";

import { revalidatePath } from "next/cache";
import { unlink } from "node:fs/promises";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { editorCompany } from "@/lib/products/editor-company";
import { logCompanyAction } from "@/lib/company-team/journal";
import { companyLogoFilePath } from "@/lib/company-logo";
import {
  BRAND_QR_SELECT,
  type BrandQrInput,
  type BrandQrReason,
  type LogoSource,
  brandQrOf,
  isLogoSource,
  parseBrandQr,
} from "@/lib/brand-qr";
import { brandQrReadableEverywhere } from "@/lib/brand-qr-check";

/**
 * Фирменный QR предприятия (слайс HD).
 *
 * Правит носитель права `promos` — ТЗ ставит настройку в «Маркетинг», и наклейки с
 * плакатами делает маркетолог; своего, пятнадцатого раздела прав не заводим (правило BE).
 *
 * **Настройка, которая не читается, не сохраняется** — так в ТЗ дословно. Проверку
 * делает независимый декодер по образцам самых длинных ссылок предприятия
 * (`brandQrReadableEverywhere`), а не правило «логотип не больше стольких процентов»:
 * доля — оценка, чтение — факт.
 */
async function gateOf(companyId: string) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return { userId: null as string | null, ok: false as const };
  const gate = await editorCompany(companyId, userId);
  if (!gate || gate.permissions.promos !== "EDIT") return { userId, ok: false as const };
  return { userId, ok: true as const };
}

export type SaveBrandQrResult =
  | { ok: true }
  | { ok: false; reason: BrandQrReason | "unauth" | "forbidden" | "not_found"; sample?: string };

export async function saveBrandQr(
  companyId: string,
  input: Omit<BrandQrInput, "logoUrl"> & { logoSource?: string | null },
): Promise<SaveBrandQrResult> {
  const gate = await gateOf(companyId);
  if (!gate.ok) return { ok: false, reason: gate.userId ? "forbidden" : "unauth" };

  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { id: true, displayName: true, logoUrl: true, qrLogoUrl: true },
  });
  if (!company) return { ok: false, reason: "not_found" };

  // Форма называет **источник**, а адрес берёт сервер из своих колонок: присланный
  // браузером адрес значил бы «поставьте в наш код вот эту чужую картинку».
  const source: LogoSource = isLogoSource(input.logoSource) ? input.logoSource : "none";
  const logoUrl = source === "company" ? company.logoUrl : source === "own" ? company.qrLogoUrl : null;
  if (source !== "none" && !logoUrl) return { ok: false, reason: "logo_not_ours" };

  const parsed = parseBrandQr({ ...input, logoUrl });
  if (!parsed.ok) return { ok: false, reason: parsed.reason };

  const origin = (process.env.PUBLIC_ORIGIN ?? "https://trientes.org").replace(/\/+$/, "");
  const check = brandQrReadableEverywhere(parsed.value, origin);
  if (!check.ok) return { ok: false, reason: "unreadable", sample: check.failed };

  await prisma.company.update({
    where: { id: companyId },
    data: {
      qrColor: parsed.value.color,
      qrCornerColor: parsed.value.cornerColor,
      qrLogoSize: parsed.value.logoSize,
      qrCaption: parsed.value.caption,
      // свой загруженный знак остаётся в колонке и при выборе «логотип карточки»:
      // переключение туда и обратно не должно стоить человеку новой загрузки
      qrLogoSource: source,
    },
  });
  await logCompanyAction({
    companyId,
    actorUserId: gate.userId,
    action: "COMPANY_QR_SET",
    subject: company.displayName,
    meta: { color: parsed.value.color, logo: parsed.value.logoUrl !== null, size: parsed.value.logoSize },
  });
  revalidatePath(`/cabinet/companies/${companyId}/brand-qr`);
  return { ok: true };
}

/** Снять фирменный вид: коды снова рисуются обычными, чёрным на белом. */
export async function clearBrandQr(companyId: string): Promise<SaveBrandQrResult> {
  const gate = await gateOf(companyId);
  if (!gate.ok) return { ok: false, reason: gate.userId ? "forbidden" : "unauth" };
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { displayName: true, qrLogoUrl: true },
  });
  if (!company) return { ok: false, reason: "not_found" };
  await prisma.company.update({
    where: { id: companyId },
    // источник знака обнуляется вместе с остальным: без этого `brandQrOf` берёт логотип
    // карточки, и «вид убран» означало бы код со знаком и уровнем H (живой прогон HD)
    data: { qrColor: null, qrCornerColor: null, qrLogoUrl: null, qrLogoSource: null, qrLogoSize: null, qrCaption: null },
  });
  // свой файл знака стираем: он больше ни на что не ссылается, а каталог иначе растёт
  const stale = companyLogoFilePath(company.qrLogoUrl, companyId);
  if (stale) await unlink(stale).catch(() => {});
  await logCompanyAction({
    companyId,
    actorUserId: gate.userId,
    action: "COMPANY_QR_CLEARED",
    subject: company.displayName,
  });
  revalidatePath(`/cabinet/companies/${companyId}/brand-qr`);
  return { ok: true };
}

/** Настройка предприятия для экранов кабинета. */
export async function readBrandQr(companyId: string) {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: BRAND_QR_SELECT,
  });
  return { brand: brandQrOf(company), row: company };
}
