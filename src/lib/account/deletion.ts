/**
 * Удаление учётной записи (слайс FG, ТЗ 13А.4).
 *
 * **Удаляем строку, а не обезличиваем.** Тень-запись со стёртыми полями надо было бы
 * читать во всех выборках — поиск, члены команд, непрочитанное, вести, — то есть новое
 * условие в десятках мест, и забытое место показывало бы удалённого как живого (болезнь
 * двух сборок BX). Схема к удалению готова сама: личное уходит каскадом, авторство в
 * чужих журналах отвязывается, и ни одной связи RESTRICT в ней не осталось.
 *
 * Чего каскад сделать не может — здесь: три препятствия, освобождение занятых мест и
 * список файлов.
 */
import { join } from "node:path";
import { prisma } from "@/lib/prisma";
import { avatarFilePath, avatarRoot } from "@/lib/avatar";
import { dossierRoot } from "@/lib/specialists/dossier-files";
import { selfEmployedRoot } from "@/lib/self-employed/files";
import { lifeRoot } from "@/lib/life/files";
import { proChatRoot } from "@/lib/specialists/chat-media-root";
import { NOT_DELETED } from "@/lib/soft-delete";

/** Что мешает удалить запись. Код — ключ слов на экране, подробности рядом. */
export type DeletionBlocker =
  /** Он владелец живого предприятия. Передачи предприятия другому владельцу в проекте
   *  нет ни одним действием (записано в CP), значит путь один — удалить предприятие:
   *  снести его вместе с чеками, товарами и партиями молча нельзя. */
  | { code: "owns_company"; companies: { id: string; name: string }[] }
  /** Он сотрудник платформы или носит роль выше посетителя: доступ выдаёт и снимает
   *  владелец (AS), и уходя сам, сотрудник не должен уносить очередь. */
  | { code: "platform_staff" }
  /** Незакрытый заказ услуги: у него вторая сторона, и уйти посреди работы нельзя. */
  | { code: "live_service_order"; count: number }
  /** Живой трудовой договор (слайс HK): обязательство со сроком предупреждения, и уйти из
   *  него одним удалением записи значило бы обойти заявление об увольнении. Путь один —
   *  подать заявление и дождаться последнего рабочего дня. */
  | { code: "live_employment"; count: number };

export type DeletionFacts = {
  role: string;
  staffActive: boolean;
  ownedCompanies: { id: string; name: string }[];
  liveServiceOrders: number;
  liveEmployment: number;
};

/** Чистое правило: его же читает экран, чтобы кнопка не обещала невозможного. */
export function deletionBlockers(facts: DeletionFacts): DeletionBlocker[] {
  const out: DeletionBlocker[] = [];
  if (facts.ownedCompanies.length > 0) {
    out.push({ code: "owns_company", companies: facts.ownedCompanies });
  }
  if (facts.role !== "USER" || facts.staffActive) out.push({ code: "platform_staff" });
  if (facts.liveServiceOrders > 0) {
    out.push({ code: "live_service_order", count: facts.liveServiceOrders });
  }
  if (facts.liveEmployment > 0) out.push({ code: "live_employment", count: facts.liveEmployment });
  return out;
}

/**
 * Живой заказ — тот, где работа идёт. `DISPUTED` **живым не считается**, хотя спор и не
 * разрешён: технадзора на платформе нет (решение DE), то есть такой заказ не закроется
 * никогда, и препятствие по нему заперло бы человека навсегда.
 */
const LIVE_ORDER_STATUS = ["REQUESTED", "ACCEPTED", "QUOTED", "IN_PROGRESS", "ACT_PENDING"] as const;

export async function readDeletionFacts(userId: string): Promise<DeletionFacts> {
  const [user, staff, owned, ownerMemberships, orders, employment] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
    prisma.staffMember.findUnique({ where: { userId }, select: { revokedAt: true } }),
    prisma.company.findMany({
      where: { ownerUserId: userId, ...NOT_DELETED },
      select: { id: true, displayName: true },
    }),
    prisma.companyMember.findMany({
      where: { userId, role: "OWNER", company: NOT_DELETED },
      select: { companyId: true, company: { select: { displayName: true } } },
    }),
    prisma.serviceOrder.count({
      where: {
        OR: [{ specialistUserId: userId }, { customerUserId: userId }],
        status: { in: [...LIVE_ORDER_STATUS] },
      },
    }),
    prisma.employmentContract.count({ where: { userId, state: { in: ["SENT", "ACTIVE"] } } }),
  ]);

  // Владение считается по двум осям: строка `Company.ownerUserId` (модерация и аудит) и
  // роль OWNER в команде (фаза 10 решает доступ именно ею). Одно без другого бывает.
  const byId = new Map<string, string>();
  for (const c of owned) byId.set(c.id, c.displayName);
  for (const m of ownerMemberships) byId.set(m.companyId, m.company.displayName);

  return {
    role: user?.role ?? "USER",
    staffActive: Boolean(staff && !staff.revokedAt),
    ownedCompanies: [...byId].map(([id, name]) => ({ id, name })),
    liveServiceOrders: orders,
    liveEmployment: employment,
  };
}

/**
 * Файлы человека: собираются **до** удаления и стираются после.
 *
 * Только под нашими корнями (приём CF): чужой адрес не наш, и трогать его нельзя.
 * Каталоги аватара и досье носят имя человека, снимки заказа — имя заказа, поэтому они
 * уходят каталогом; кадры объявлений и отзывов лежат в общем корне паспортов и
 * стираются по именам.
 */
export type FilesToErase = { dirs: string[]; files: string[] };

const PRODUCT_PREFIX = "/uploads/products/";

function productMediaPath(url: unknown): string | null {
  if (typeof url !== "string" || !url.startsWith(PRODUCT_PREFIX)) return null;
  const name = url.slice(PRODUCT_PREFIX.length);
  // Имя придумываем мы: кадр объявления `mp-`, фото отзыва `rv-`. Чужого имени в этом
  // списке быть не может, и склейки пути — тоже.
  if (!/^(mp|rv)-[0-9a-f]{24}\.(png|jpg|jpeg|webp|mp4)$/.test(name)) return null;
  return join(process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products"), name);
}

function urlsFromJson(value: unknown): unknown[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => (v && typeof v === "object" ? (v as { url?: unknown }).url : v));
}

export async function collectFilesToErase(userId: string): Promise<FilesToErase> {
  const [user, minis, reviews, orders, threads, selfEmployed] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { image: true } }),
    prisma.miniPassport.findMany({ where: { authorUserId: userId }, select: { photos: true, videoUrl: true } }),
    prisma.productReview.findMany({ where: { userId }, select: { photos: true } }),
    prisma.serviceOrder.findMany({
      where: { OR: [{ specialistUserId: userId }, { customerUserId: userId }] },
      select: { id: true },
    }),
    // Вложения переписки (слайс FP) лежат каталогом на нитку, а нитка уходит каскадом
    // вместе с человеком — значит и файлы обеих сторон уходят с ней.
    prisma.specialistThread.findMany({
      where: { OR: [{ specialistUserId: userId }, { customerUserId: userId }] },
      select: { id: true },
    }),
    // Фотографии чеков расходов (слайс HM) лежат каталогом на строку бухгалтерии, а она
    // уходит каскадом вместе с человеком — значит и каталог уходит с ней.
    prisma.selfEmployedAccount.findUnique({ where: { userId }, select: { id: true } }),
  ]);

  const files = new Set<string>();
  const avatar = avatarFilePath(user?.image ?? null, userId);
  if (avatar) files.add(avatar);
  for (const m of minis) {
    for (const u of [...urlsFromJson(m.photos), m.videoUrl]) {
      const p = productMediaPath(u);
      if (p) files.add(p);
    }
  }
  for (const r of reviews) {
    for (const u of urlsFromJson(r.photos)) {
      const p = productMediaPath(u);
      if (p) files.add(p);
    }
  }

  const orderRoot = process.env.ORDER_MEDIA_ROOT ?? join(process.cwd(), ".private-uploads", "orders");
  const dirs = [
    join(avatarRoot(), userId),
    join(dossierRoot(), userId),
    join(lifeRoot(), userId),
    ...orders.map((o) => join(orderRoot, o.id)),
    ...threads.map((t) => join(proChatRoot(), t.id)),
    ...(selfEmployed ? [join(selfEmployedRoot(), selfEmployed.id)] : []),
  ];

  return { dirs, files: [...files] };
}
