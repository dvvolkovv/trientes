import { NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { prisma } from "@/lib/prisma";
import { requireQueue } from "@/lib/authz/guard";
import { quarantineRoot } from "@/lib/media/quarantine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  mp4: "video/mp4",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  wav: "audio/wav",
  pdf: "application/pdf",
};

/**
 * Спорный материал — глазами проверяющего (слайс EK).
 *
 * Файл уехал в карантин вне корня выдачи, то есть обычный адрес отдаёт 404 — иначе
 * «скрыт» не значило бы ничего. Но решение принимает человек, и смотреть ему надо **тот
 * самый** материал: отдаём его Node с проверкой права на очередь, как вложение дела (AO).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ claimId: string }> }) {
  const { claimId } = await params;
  const gate = await requireQueue("mediaClaims", "VIEW");
  if (!gate.ok) {
    return NextResponse.json({ error: gate.reason }, { status: gate.reason === "unauth" ? 401 : 403 });
  }

  const claim = await prisma.mediaClaim.findUnique({
    where: { id: claimId },
    select: { path: true, quarantinePath: true },
  });
  if (!claim?.quarantinePath) return NextResponse.json({ error: "gone" }, { status: 404 });

  // Путь из базы, но проверка «внутри корня» обязательна: дамп могли и поправить руками.
  const root = resolve(quarantineRoot());
  const file = resolve(claim.quarantinePath);
  if (!file.startsWith(root + sep)) return NextResponse.json({ error: "bad_path" }, { status: 400 });

  const bytes = await readFile(file).catch(() => null);
  if (!bytes) return NextResponse.json({ error: "gone" }, { status: 404 });

  const ext = (claim.path.split(".").pop() ?? "").toLowerCase();
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "content-type": MIME[ext] ?? "application/octet-stream",
      "content-disposition": "inline",
      "cache-control": "private, no-store",
    },
  });
}
