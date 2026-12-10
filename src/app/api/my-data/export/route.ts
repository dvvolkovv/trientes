import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { loadMfaGate } from "@/lib/authz/guard";
import { collectMyData, exportFileName } from "@/lib/account/export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Выгрузка своих данных файлом (слайс FG, ТЗ 13А.4).
 *
 * Своему сеансу и только ему: это всё, что у нас есть о человеке. Второй фактор
 * спрашивается, если заведён (`loadMfaGate`) — та же калитка, что у правки профиля;
 * свежего входа, в отличие от удаления, не требуем: чтение ничего не меняет.
 */
export async function GET() {
  const session = await auth();
  const userId = (session?.user as { id?: string } | undefined)?.id ?? null;
  if (!userId) return NextResponse.json({ error: "unauth" }, { status: 401 });
  if ((await loadMfaGate()) === "verify") {
    return NextResponse.json({ error: "verify_first" }, { status: 403 });
  }

  const now = new Date();
  const data = await collectMyData(userId, now);
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { username: true } });

  return new NextResponse(JSON.stringify(data, null, 2), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${exportFileName(me?.username ?? null, now)}"`,
      "cache-control": "no-store",
    },
  });
}
