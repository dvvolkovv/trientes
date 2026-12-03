import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import {
  cleanFilename,
  dossierRoot,
  extForMime,
} from "@/lib/specialists/dossier-files";
import {
  DOSSIER_DOCS_MAX,
  DOSSIER_FILE_MAX_BYTES,
  parseDossierDoc,
} from "@/lib/specialists/dossier";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Сохранение бумаги досье — **одна дверь** на заведение и правку (слайс DF).
 *
 * Почему не серверное действие плюс отдельная загрузка: бумага без
 * доказательства не заводится вовсе (`proof_required`), а файл без строки
 * положить некуда — две двери дали бы либо черновик без доказательства, либо
 * двух авторов одной строки (правило BI «у остатка один автор»).
 *
 * **Файл правкой не заменяется** (дословно решение BV): это другая бумага, а
 * предприятие, которому уже открыли доступ, видело именно её. Нужна другая —
 * удалить и приложить заново.
 */
export async function POST(req: Request) {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "bad_form" }, { status: 400 });

  const docId = String(form.get("docId") ?? "").trim() || null;
  const file = form.get("file");
  const hasNewFile = file instanceof File && file.size > 0;

  const existing = docId
    ? await prisma.specialistDocument.findFirst({
        where: { id: docId, userId },
        select: { id: true, fileName: true },
      })
    : null;
  if (docId && !existing) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (hasNewFile && existing?.fileName) {
    return NextResponse.json({ error: "file_locked" }, { status: 400 });
  }

  const parsed = parseDossierDoc({
    kind: form.get("kind"),
    kindCustom: form.get("kindCustom"),
    title: form.get("title"),
    issuer: form.get("issuer"),
    issuedOn: form.get("issuedOn"),
    expiresOn: form.get("expiresOn"),
    linkUrl: form.get("linkUrl"),
    hasFile: hasNewFile || Boolean(existing?.fileName),
  });
  if (!parsed.ok) return NextResponse.json({ error: parsed.reason }, { status: 400 });
  const v = parsed.values;

  if (!existing) {
    const count = await prisma.specialistDocument.count({ where: { userId } });
    if (count >= DOSSIER_DOCS_MAX) return NextResponse.json({ error: "too_many" }, { status: 400 });
  }

  let fileName: string | null = null;
  let filename: string | null = null;
  let size: number | null = null;
  let mime: string | null = null;
  if (hasNewFile) {
    const bytes = Buffer.from(await (file as File).arrayBuffer());
    if (bytes.length > DOSSIER_FILE_MAX_BYTES) {
      return NextResponse.json({ error: "too_large" }, { status: 400 });
    }
    // Тип из того же белого списка, что вложения AO; `svg` в него не входит —
    // это исполняемая разметка.
    const ext = extForMime((file as File).type);
    if (!ext) return NextResponse.json({ error: "bad_type" }, { status: 400 });
    fileName = `${randomBytes(12).toString("hex")}.${ext}`;
    filename = cleanFilename((file as File).name || fileName);
    size = bytes.length;
    mime = (file as File).type;
    await mkdir(join(dossierRoot(), userId), { recursive: true });
    await writeFile(join(dossierRoot(), userId, fileName), bytes);
  }

  const data = {
    kind: v.kind,
    kindCustom: v.kindCustom,
    title: v.title,
    issuer: v.issuer,
    issuedOn: v.issuedOn,
    expiresOn: v.expiresOn,
    linkUrl: v.linkUrl,
    ...(hasNewFile ? { fileName, filename, size, mime } : {}),
  };

  const row = existing
    ? await prisma.specialistDocument.update({ where: { id: existing.id }, data, select: { id: true } })
    : await prisma.specialistDocument.create({ data: { userId, ...data }, select: { id: true } });

  revalidatePath("/", "layout");
  return NextResponse.json({ ok: true, id: row.id });
}
