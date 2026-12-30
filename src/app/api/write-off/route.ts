import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { canWrite, editorCompany } from "@/lib/products/editor-company";
import { createWriteOff } from "@/lib/warehouse/write-off-write";
import {
  WRITE_OFF_PHOTOS_MAX,
  WRITE_OFF_PHOTO_MAX_BYTES,
  writeOffPhotoExt,
  writeOffRoot,
} from "@/lib/warehouse/write-off-files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Акт списания вместе с фото — **одна дверь** на строку и файлы (приём JN и HM): две двери
 * дали бы либо акт без фото, либо фото без акта. Калитка та же, что была у серверного
 * действия: право `warehouses: EDIT`, участок проверяет ядро `createWriteOff`.
 */
export async function POST(req: Request) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ ok: false, reason: "unauth" }, { status: 401 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ ok: false, reason: "bad_form" }, { status: 400 });
  const str = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  const companyId = str("companyId");
  const gate = await editorCompany(companyId, userId);
  if (!canWrite(gate, "warehouses")) return NextResponse.json({ ok: false, reason: "forbidden" }, { status: 403 });

  const files = form.getAll("photo").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > WRITE_OFF_PHOTOS_MAX) {
    return NextResponse.json({ ok: false, reason: "photos_too_many" }, { status: 400 });
  }
  // Сначала проверяем все файлы, потом пишем: отказ по третьему не оставит двух сирот.
  const prepared: { name: string; bytes: Buffer }[] = [];
  for (const f of files) {
    const bytes = Buffer.from(await f.arrayBuffer());
    if (bytes.length > WRITE_OFF_PHOTO_MAX_BYTES) {
      return NextResponse.json({ ok: false, reason: "photo_too_large" }, { status: 400 });
    }
    const ext = writeOffPhotoExt(bytes.subarray(0, 16));
    if (!ext) return NextResponse.json({ ok: false, reason: "photo_bad_type" }, { status: 400 });
    prepared.push({ name: `${randomBytes(12).toString("hex")}.${ext}`, bytes });
  }

  const dir = join(writeOffRoot(), companyId);
  if (prepared.length > 0) {
    await mkdir(dir, { recursive: true });
    for (const p of prepared) await writeFile(join(dir, p.name), p.bytes);
  }
  const cleanup = () =>
    Promise.all(prepared.map((p) => rm(join(dir, p.name), { force: true }).catch(() => {})));

  try {
    const r = await createWriteOff({
      companyId,
      userId,
      gate: gate!,
      productId: str("productId"),
      warehouseId: str("warehouseId"),
      lotId: str("lotId") || null,
      reason: str("reason"),
      note: str("note"),
      qty: str("qty"),
      supplierId: str("supplierId") || null,
      photoNames: prepared.map((p) => p.name),
    });
    if (!r.ok) {
      await cleanup();
      return NextResponse.json(r, { status: 400 });
    }
    revalidatePath(`/[locale]/cabinet/companies/${companyId}/warehouses`, "page");
    revalidatePath(`/[locale]/cabinet/companies/${companyId}/write-offs`, "page");
    revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/[productId]`, "page");
    revalidatePath(`/[locale]/product/${r.slug}`, "page");
    return NextResponse.json({ ok: true, id: r.id, number: r.number, pending: r.pending });
  } catch (e) {
    await cleanup();
    throw e;
  }
}
