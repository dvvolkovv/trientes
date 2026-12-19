import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { editorCompany } from "@/lib/products/editor-company";
import {
  COMPANY_LOGO_MAX_BYTES,
  companyLogoExtension,
  companyLogoFilePath,
  companyLogoRoot,
  companyLogoUrl,
} from "@/lib/company-logo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Знак для середины фирменного QR (слайс HD). Отдельный от логотипа карточки, потому
 * что коду нужен **квадратный** знак: прямоугольный логотип в квадрате середины
 * ужимается и читается хуже, чем отдельная марка. ТЗ так и говорит: «берётся из
 * карточки или загружается отдельно».
 *
 * Корень и проверка типа — те же, что у логотипа карточки (BU): второго корня под
 * картинку того же предприятия не заводим, каталог один (правило AU).
 */
export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "bad_form" }, { status: 400 });
  const companyId = String(form.get("companyId") ?? "");
  if (!companyId) return NextResponse.json({ error: "company_required" }, { status: 400 });

  // то же право, что у самой настройки: фирменный вид ведёт маркетолог
  const gate = await editorCompany(companyId, userId);
  if (!gate || gate.permissions.promos !== "EDIT") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "no_file" }, { status: 400 });
  if (file.size > COMPANY_LOGO_MAX_BYTES) return NextResponse.json({ error: "too_large" }, { status: 400 });

  const bytes = Buffer.from(await file.arrayBuffer());
  const ext = companyLogoExtension(bytes.subarray(0, 16));
  if (!ext) return NextResponse.json({ error: "bad_type" }, { status: 400 });

  const name = `qr-${randomBytes(12).toString("hex")}.${ext}`;
  const dir = join(companyLogoRoot(), companyId);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, name), bytes);

  const previous = await prisma.company.findUnique({ where: { id: companyId }, select: { qrLogoUrl: true } });
  const url = companyLogoUrl(companyId, name);
  await prisma.company.update({ where: { id: companyId }, data: { qrLogoUrl: url } });
  const stale = companyLogoFilePath(previous?.qrLogoUrl ?? null, companyId);
  if (stale) await unlink(stale).catch(() => {});

  return NextResponse.json({ ok: true, url });
}
