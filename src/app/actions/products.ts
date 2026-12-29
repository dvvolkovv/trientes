"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { ensureCase } from "@/lib/cases/ensure";
import { slugCandidates, slugify } from "@/lib/slugify";
import { parseGtin } from "@/lib/products/gtin";
import { editorCompany, passportMembership } from "@/lib/products/editor-company";
import { hasBanned } from "@/lib/products/restrictions";
import { enforceBannedRestriction } from "@/lib/products/restriction-enforce";
import { applyProductLicenseHolds } from "@/lib/products/license-hold";
import { logCompanyAction } from "@/lib/company-team/journal";
import { can } from "@/lib/company-team/permissions";
import {
  DAILY_EDITS,
  DAILY_PRODUCTS,
  editKind,
  revertPatch,
  withinDailyLimit,
} from "@/lib/products/rules";
import { notifyPassportEvent, stewardCompanyId } from "@/lib/products/notify";
import { syncVariantsToParent } from "@/lib/products/variant-sync";
import { findSimilarProducts, readCatalog } from "@/lib/products/read";
import { PUBLISH_CONSENT_VERSION, publishReadiness } from "@/lib/products/publish";
import { blocksPublication, callsModerator } from "@/lib/products/ai-check";
import { ensureAiCheck, readStoredCheck } from "@/lib/products/ai-check-run";
import { notifyStaffAboutAiCheck } from "@/lib/products/ai-staff-notify";
import { pickLocale } from "@/lib/locales";
import { levelInputOf } from "@/lib/products/level-input";
import { liveAttestationCount } from "@/lib/products/attestation-read";
import { sellerAccessActor, sellerAccessDecision } from "@/lib/products/seller-access";
import { parseClaimProof, type ClaimProofInput } from "@/lib/products/claim-proof";
import { TRACKED_FIELDS, diffProduct, validateProductInput, type ProductInput, type TrackedField } from "@/lib/products/validate";
import { BLOCK_LABEL_KEY, blocksOutside } from "@/lib/products/blocks";
import { applyProductFields } from "@/lib/products/apply-fields";
import { firstStep, splitChanges, stepsFor } from "@/lib/products/approval";
import { readLiveApprovers } from "@/lib/products/approval-read";
import { notifyBlockApproval } from "@/lib/products/approval-notify";
import { resolveRubricAttach } from "@/lib/rubrics/attach";
import { readPolicyRows } from "@/lib/policies/read";
import { policyForNewPassport, policyFromChoice } from "@/lib/policies/resolve";
import { policyPassportPatch } from "@/lib/policies/apply";

type Fail = { ok: false; reason: string };
const fail = (reason: string): Fail => ({ ok: false, reason });

async function requireUser() {
  const session = await auth();
  return (session?.user as { id?: string } | undefined)?.id ?? null;
}

function dayAgo(): Date {
  return new Date(Date.now() - 86_400_000);
}

async function freeSlug(name: string): Promise<string> {
  const base = slugify(name, "product");
  for (const candidate of slugCandidates(base, 6)) {
    const taken = await prisma.product.findUnique({ where: { slug: candidate }, select: { id: true } });
    if (!taken) return candidate;
  }
  return `${base}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Паспорт по штрихкоду: форма заведения сначала спрашивает код, чтобы не плодить дубли. */
export async function findProductByGtin(raw: string) {
  const gtin = parseGtin(raw);
  if (!gtin) return { ok: false as const, reason: "gtin_invalid" as const };
  const product = await prisma.product.findFirst({
    where: { gtin, deletedAt: null },
    select: { id: true, slug: true, name: true, ownerCompanyId: true, publishedAt: true },
  });
  // Штрихкод в базе уникален глобально, поэтому его держит и чужой черновик. Говорим об
  // этом прямо, но **без ссылки**: страницы чужого черновика спрашивающий не увидит
  // (решение DH), и ссылка вела бы в 404.
  return {
    ok: true as const,
    product: product ? { ...product, published: product.publishedAt !== null } : null,
  };
}

/**
 * Поиск паспорта в облаке для шага 1 мастера (ТЗ WPP 9.1, путь «Добавить существующий»).
 *
 * Отдельное действие, а не публичный каталог: мастеру нужно знать, нет ли у этого
 * предприятия предложения к найденному паспорту — иначе «Продаю это» вело бы туда, где
 * цена уже стоит. Черновиков тут нет по построению (`VISIBLE_PRODUCT`): подключиться к
 * странице, которой человек не видит, нельзя.
 */
export async function searchProductsToSell(companyId: string, q: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const company = await editorCompany(companyId, userId);
  if (!company || !can(company.permissions, "products", "EDIT")) return fail("forbidden");

  const query = (q ?? "").trim();
  if (query.length < 2) return { ok: true as const, rows: [] };

  const { rows } = await readCatalog({ q: query, page: 1, includeVariants: true });
  const mine = rows.length
    ? await prisma.productOffer.findMany({
        where: { companyId, productId: { in: rows.map((r) => r.id) } },
        select: { productId: true },
      })
    : [];
  const mineIds = new Set(mine.map((m) => m.productId));

  // Режим доступа каждой находки (слайс EF, ТЗ WPP 9.2): паспорт с закрытым режимом
  // ведёт не на шаг цены, а на заявку — кнопка, за которой стоит отказ, была бы
  // обманкой (правило BI). Считаем **одним запросом на весь список**, а не на строку:
  // запрос на карточку уже однажды ронял страницу (дефект производительности AD).
  const shown = rows.slice(0, 12);
  const gates = shown.length
    ? await prisma.product.findMany({
        where: { id: { in: shown.map((r) => r.id) } },
        select: {
          id: true,
          ownerCompanyId: true,
          createdByCompanyId: true,
          publishedAt: true,
          sellerAccess: true,
        },
      })
    : [];
  const actors = new Set(gates.map((g) => sellerAccessActor(g)).filter((x): x is string => x !== null));
  const [requests, dealerOf] = await Promise.all([
    shown.length
      ? prisma.sellerAccessRequest.findMany({
          where: { companyId, productId: { in: shown.map((r) => r.id) } },
          select: {
            productId: true,
            status: true,
            decisionReason: true,
            conditions: true,
            revokedAt: true,
            revokeReason: true,
          },
        })
      : Promise.resolve([]),
    actors.size
      ? prisma.companyDealer.findMany({
          where: { dealerCompanyId: companyId, ownerCompanyId: { in: [...actors] } },
          select: { ownerCompanyId: true },
        })
      : Promise.resolve([]),
  ]);
  const requestBy = new Map(requests.map((r) => [r.productId, r]));
  const dealerFor = new Set(dealerOf.map((d) => d.ownerCompanyId));
  const accessBy = new Map(
    gates.map((g) => [
      g.id,
      sellerAccessDecision({
        product: g,
        companyId,
        isDealer: dealerFor.has(sellerAccessActor(g) ?? ""),
        request: requestBy.get(g.id) ?? null,
      }),
    ]),
  );

  return {
    ok: true as const,
    rows: shown.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      brand: r.brand,
      kind: r.kind,
      category: r.category,
      photoUrl: r.photoUrl,
      ownerName: r.ownerName,
      mine: mineIds.has(r.id),
      access: accessBy.get(r.id) ?? "allow",
    })),
  };
}

export async function createProduct(
  companyId: string,
  input: ProductInput,
  /**
   * Выбор политики в мастере (ТЗ WPP 19.3, первый шаг создания). Не назван — политика
   * выводится из цепочки предприятия: шаблон категории → умолчание (слайс ES).
   */
  policyChoice?: { templateId?: string | null; preset?: string | null } | null,
) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const company = await editorCompany(companyId, userId);
  // У нового паспорта хозяина нет по определению — правило то же, что у правки.
  // Новый паспорт — черновик этого же предприятия: хозяина у него нет по определению.
  const fresh = {
    ownerCompanyId: null,
    createdByCompanyId: companyId,
    publishedAt: null,
    suspendedAt: null,
    mergedIntoId: null,
    deletedAt: null,
  };
  // Нового паспорта ещё нет, участия в нём быть не может.
  if (editKind(fresh, company, null) === "forbidden") {
    return fail("forbidden");
  }

  // Рубрика разрешается **до** проверки: от неё зависят и шаблон характеристик, и
  // категория каталога (выбор направления её подставляет — ось не раздваивается).
  const rubric = await resolveRubricAttach(input.rubricId, input.rubricStyleIds, null, typeof input.kind === "string" ? input.kind : null);
  if (!rubric.ok) return fail(rubric.reason);

  const v = validateProductInput(
    { ...input, category: rubric.data.categoryKey ?? input.category },
    rubric.data.fields,
  );
  if (!v.ok) return fail(v.reason);

  const madeToday = await prisma.product.count({
    where: { createdByCompanyId: companyId, createdAt: { gte: dayAgo() } },
  });
  if (!withinDailyLimit(madeToday, DAILY_PRODUCTS)) return fail("daily_limit");

  if (v.data.gtin) {
    const taken = await prisma.product.findFirst({
      where: { gtin: v.data.gtin, deletedAt: null },
      select: { slug: true, publishedAt: true },
    });
    // Склейка по штрихкоду и есть смысл кода: второй продавец идёт в существующий
    // паспорт, а не заводит второй. Код, занятый чужим черновиком, — отдельные слова без
    // ссылки: той страницы спрашивающий не увидит.
    if (taken && taken.publishedAt === null) return { ok: false as const, reason: "gtin_taken_draft" as const };
    if (taken) return { ok: false as const, reason: "gtin_taken" as const, slug: taken.slug };
  }

  const slug = await freeSlug(v.data.name);
  // Политика паспорта (слайс ES). Она заполняет только то, чего в форме заведения нет —
  // режим доступа продавцов и экспортный блок, — а запись «по какой политике заведено»
  // ставится всегда: `Company.sellerAccessDefault` слайса EF обещал это умолчание в
  // своём же комментарии и не читался ни одной строкой кода.
  const policyRows = await readPolicyRows(companyId);
  const policy = policyChoice
    ? policyFromChoice(policyRows, policyChoice)
    : policyForNewPassport(policyRows, v.data.category);
  const product = await prisma.product.create({
    data: {
      slug,
      createdByCompanyId: companyId,
      ...policyPassportPatch(policy),
      name: v.data.name,
      kind: v.data.kind,
      brand: v.data.brand,
      manufacturerName: v.data.manufacturerName,
      category: v.data.category,
      language: v.data.language,
      gtin: v.data.gtin,
      description: v.data.description,
      usage: v.data.usage,
      ingredients: v.data.ingredients,
      attributes: v.data.attributes,
      photos: v.data.photos,
      videoUrl: v.data.videoUrl,
      documents: v.data.documents,
      rubricId: v.data.rubricId,
      rubricStyleIds: v.data.rubricStyleIds,
      // Гарантия производителя (слайс EJ): её спрашивают на том же шаге, где название, и
      // забудь её здесь — набранное в мастере при заведении паспорта пропало бы молча.
      warrantyMonths: v.data.warrantyMonths,
      warrantyTerms: v.data.warrantyTerms,
      // Ставка рекомендателю (слайс GI) — там же, на шаге «Основное»: забудь её здесь, и
      // набранное в мастере пропало бы молча.
      referralPercent: v.data.referralPercent,
      hsCode: v.data.hsCode,
      originCountry: v.data.originCountry,
      // Ссылки бренда (слайс ET): их спрашивают на том же шаге, где название, и забудь их
      // здесь — набранное в мастере при заведении паспорта пропало бы молча.
      brandWebsite: v.data.brandWebsite,
      socials: v.data.socials,
      // Размерная сетка (слайс FB): её спрашивают на шаге характеристик мастера, и забудь
      // её здесь — набранное при заведении паспорта пропало бы молча.
      sizeChart: v.data.sizeChart ?? undefined,
      // Происхождение (слайс FE): его спрашивают на шаге подробностей мастера, и забудь
      // его здесь — набранное при заведении паспорта пропало бы молча.
      materials: v.data.materials.length > 0 ? v.data.materials : undefined,
      supplyChain: v.data.supplyChain.length > 0 ? v.data.supplyChain : undefined,
    },
    select: { id: true, slug: true },
  });

  await prisma.productEdit.create({
    data: { productId: product.id, companyId, userId, field: "created", after: { name: v.data.name } },
  });

  await logCompanyAction({ companyId, actorUserId: userId, action: "PRODUCT_CREATED", subject: v.data.name, meta: { slug: product.slug } });
  // Каталог не освежаем: новый паспорт — черновик, и снаружи его нет (слайс DH). Это
  // делает `publishProduct`.
  return { ok: true as const, id: product.id, slug: product.slug };
}

/**
 * Правка. У паспорта без хозяина пишется сразу; у паспорта с хозяином чужая правка
 * становится предложением (`ProductRevision`) — решает хозяин, а не администратор
 * платформы: это спор двух предприятий о свойствах их товара.
 */
export async function updateProduct(companyId: string, productId: string, input: ProductInput) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const [company, product] = await Promise.all([
    editorCompany(companyId, userId),
    prisma.product.findUnique({ where: { id: productId } }),
  ]);
  if (!product) return fail("not_found");
  // Участие в паспорте (слайс ED): подключённое владельцем предприятие правит прямо, но
  // только открытые ему блоки — проверка ниже, после подсчёта изменившихся полей.
  const membership = await passportMembership(productId, company?.id ?? null);
  const kind = editKind(product, company, membership);
  if (kind === "forbidden") return fail("forbidden");

  const rubric = await resolveRubricAttach(
    input.rubricId,
    input.rubricStyleIds,
    product.rubricId,
    typeof input.kind === "string" ? input.kind : product.kind,
  );
  if (!rubric.ok) return fail(rubric.reason);

  const v = validateProductInput(
    { ...input, category: rubric.data.categoryKey ?? input.category },
    rubric.data.fields,
  );
  if (!v.ok) return fail(v.reason);

  if (v.data.gtin && v.data.gtin !== product.gtin) {
    const taken = await prisma.product.findFirst({
      where: { gtin: v.data.gtin, deletedAt: null, id: { not: productId } },
      select: { slug: true, publishedAt: true },
    });
    if (taken && taken.publishedAt === null) return { ok: false as const, reason: "gtin_taken_draft" as const };
    if (taken) return { ok: false as const, reason: "gtin_taken" as const, slug: taken.slug };
  }

  const changes = diffProduct(product as unknown as Record<string, unknown>, v.data as unknown as Record<string, unknown>);
  if (changes.length === 0) return { ok: true as const, changed: 0, kind };

  // Участник правит только открытые ему блоки, и чужое поле отвергается **вслух**: форма
  // присылает весь паспорт, и обрезанное сохранение читалось бы как «сохранили всё»
  // (правило BK). Отвечаем блоками, а не полями: человеку сказано, чего ему не открыли.
  if (kind === "member") {
    const outside = blocksOutside(changes.map((c) => String(c.field)), membership?.blocks ?? []);
    if (outside.length > 0) return { ok: false as const, reason: "blocks_forbidden" as const, blocks: outside };
  }

  if (kind === "revision") {
    const revision = await prisma.productRevision.create({
      data: {
        productId,
        companyId,
        userId,
        patch: changes.map((c) => ({ field: c.field, after: c.after })) as never,
      },
      select: { id: true },
    });
    await logCompanyAction({
      companyId,
      actorUserId: userId,
      action: "PRODUCT_UPDATED",
      subject: product.name,
      meta: { kind, fields: changes.map((c) => c.field) },
    });
    // До слайса DH предложение правки заводилось молча: хозяин узнавал о нём, только
    // открыв паспорт в кабинете (ТЗ 9.1 требует уведомления).
    await notifyPassportEvent({
      kind: "revision_proposed",
      companyId: product.ownerCompanyId,
      productId,
      productName: product.name,
      number: product.slug,
      actor: company?.displayName ?? null,
      excludeUserId: userId,
    });
    return { ok: true as const, changed: changes.length, kind, revisionId: revision.id };
  }

  const editsToday = await prisma.productEdit.count({
    where: { companyId, createdAt: { gte: dayAgo() } },
  });
  if (!withinDailyLimit(editsToday, DAILY_EDITS)) return fail("daily_limit");

  // Делегированная модерация блоков (ТЗ 13.3, слайс EE). Очередь есть только у блока,
  // которому владелец предприятия назначил согласующего: правило BB («правка идёт без
  // очереди, иначе наполнение каталога умрёт») не отменяется, а дополняется. Поэтому
  // одно сохранение расщепляется — поля блоков без очереди пишутся сразу, остальные
  // уезжают заявками, и это сказано числом на экране, а не обрезано молча (правило BK).
  const { live: approvers, blocks: underApproval } = await readLiveApprovers(productId);
  const split = splitChanges(changes, underApproval);
  const queued: { block: string; id: string }[] = [];
  if (split.queued.length > 0) {
    const ai = await prisma.productAiCheck.findUnique({
      where: { productId },
      select: { verdict: true },
    });
    for (const group of split.queued) {
      const steps = stepsFor(approvers, group.block);
      const step = firstStep(steps);
      if (step === null) continue;
      // Двух ждущих заявок на один блок не бывает: согласующий иначе одобрял бы патч,
      // выбранный не им (прецеденты BM и CC — новая правка гасит прежнюю).
      await prisma.productBlockChange.updateMany({
        where: { productId, block: group.block, status: "PENDING" },
        data: { status: "SUPERSEDED", closedAt: new Date(), closedById: userId },
      });
      const row = await prisma.productBlockChange.create({
        data: {
          productId,
          companyId,
          userId,
          block: group.block,
          patch: group.changes.map((c) => ({ field: c.field, before: c.before ?? null, after: c.after })) as never,
          aiVerdict: ai?.verdict ?? null,
          step,
        },
        select: { id: true },
      });
      queued.push({ block: group.block, id: row.id });
      await logCompanyAction({
        companyId,
        actorUserId: userId,
        action: "BLOCK_CHANGE_QUEUED",
        subject: product.name,
        meta: { block: group.block, fields: group.changes.map((c) => c.field) },
      });
      await notifyBlockApproval({
        kind: "queued",
        userIds: approvers.filter((r) => r.block === group.block && r.step === step).map((r) => r.userId),
        productId,
        productName: product.name,
        blockLabelKey: BLOCK_LABEL_KEY[group.block],
        companyId,
        excludeUserId: userId,
      });
    }
  }
  if (split.direct.length === 0) {
    revalidatePath(`/[locale]/cabinet/companies/${companyId}/products/${productId}`, "page");
    return { ok: true as const, changed: 0, kind, queued };
  }
  const applied = split.direct;

  await applyProductFields(productId, companyId, userId, applied, null);
  // Варианты — та же модель по определению: тип, категория и язык у них общие, а имя
  // собрано из имени модели (слайс DT). Правка модели переносится на них записью, а не
  // чтением, потому что по этим колонкам идут отборы каталога.
  if (
    !product.parentId &&
    applied.some((c) =>
      ["name", "kind", "category", "language", "rubricId", "rubricStyleIds", "restrictions"].includes(
        String(c.field),
      ),
    )
  ) {
    const after = new Map(applied.map((c) => [String(c.field), c.after]));
    await syncVariantsToParent({
      id: productId,
      name: String(after.get("name") ?? product.name),
      kind: String(after.get("kind") ?? product.kind),
      category: String(after.get("category") ?? product.category),
      language: String(after.get("language") ?? product.language),
      rubricId: (after.get("rubricId") as string | null | undefined) ?? product.rubricId,
      rubricStyleIds: (after.get("rubricStyleIds") as string[] | undefined) ?? product.rubricStyleIds,
      restrictions: (after.get("restrictions") as string[] | undefined) ?? product.restrictions,
    }).catch((err) => {
      // Сбой согласования правку модели не роняет: имя варианта поправит следующая
      // правка, а отказ оставил бы продавца без сохранения (прецедент AN).
      console.error("[product-variants] sync failed:", err);
      return 0;
    });
  }
  // Группы ограничений (ТЗ WPP 12.4, слайс EH). Признак — свойство вещи, поэтому
  // наследуется вариантом записью; запрещённая группа у опубликованного паспорта снимает
  // его с витрины, а ограниченная меняет доступность предложений всех продавцов разом,
  // и оставить расчёт до ночи значило бы продавать без лицензии там, где её потребовали.
  if (applied.some((c) => String(c.field) === "restrictions")) {
    const after = applied.find((c) => String(c.field) === "restrictions");
    const keys = Array.isArray(after?.after) ? (after?.after as string[]) : [];
    const enforced = await enforceBannedRestriction({
      product: {
        id: product.id,
        name: product.name,
        slug: product.slug,
        parentId: product.parentId,
        publishedAt: product.publishedAt,
        suspendedAt: product.suspendedAt,
      },
      restrictions: keys,
      actorUserId: userId,
    }).catch((err) => {
      console.error("[restrictions] enforce failed:", err);
      return { suspended: false, keys: [] as string[] };
    });
    await applyProductLicenseHolds(productId).catch((err: unknown) =>
      console.error("[restrictions] license holds failed:", err),
    );
    if (enforced.suspended) {
      revalidatePath("/", "layout");
      return { ok: true as const, changed: applied.length, kind, queued, suspended: enforced.keys };
    }
  }
  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  return { ok: true as const, changed: applied.length, kind, queued };
}

/** Запись полей и истории одной транзакцией: правка без записи в историю — это потеря автора. */

/** Откат правки — новая запись истории «вернуть как было», а не удаление прежней. */
export async function revertProductEdit(companyId: string, editId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const edit = await prisma.productEdit.findUnique({
    where: { id: editId },
    select: { id: true, productId: true, field: true, before: true, after: true },
  });
  if (!edit) return fail("not_found");
  if (!(TRACKED_FIELDS as readonly string[]).includes(edit.field)) return fail("not_revertable");

  const [company, product] = await Promise.all([
    editorCompany(companyId, userId),
    prisma.product.findUnique({ where: { id: edit.productId } }),
  ]);
  if (!product) return fail("not_found");
  if (editKind(product, company, null) !== "direct") return fail("forbidden");

  const patch = revertPatch(edit);
  await applyProductFields(edit.productId, companyId, userId, [{ field: patch.field, before: edit.after, after: patch.after }], edit.id);
  await logCompanyAction({ companyId, actorUserId: userId, action: "PRODUCT_EDIT_REVERTED", subject: product.name, meta: { field: patch.field } });
  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  return { ok: true as const };
}

/** Заявка производителя на владение паспортом: дело в очереди `products`. */
export async function submitProductClaim(
  companyId: string,
  productId: string,
  /**
   * Доказательства прав на бренд (ТЗ 13А.3, слайс FC). Одной строкой слов это
   * быть не может: лист проверок требует от модератора ответить «право на бренд
   * доказано», а доказательства в деле не было ни одного.
   */
  proof: ClaimProofInput,
) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const company = await editorCompany(companyId, userId);
  if (!company || company.status !== "APPROVED" || company.suspendedAt || company.deletedAt) return fail("forbidden");
  if (!can(company.permissions, "products", "EDIT")) return fail("forbidden");

  const product = await prisma.product.findFirst({ where: { id: productId, deletedAt: null } });
  if (!product) return fail("not_found");
  if (product.ownerCompanyId) return fail("already_owned");

  const parsed = parseClaimProof(proof);
  if (!parsed.ok) return fail(parsed.reason);

  const pending = await prisma.productClaim.findFirst({
    where: { productId, status: "PENDING" },
    select: { id: true, companyId: true },
  });
  if (pending) return fail(pending.companyId === companyId ? "already_pending" : "claim_pending");

  const claim = await prisma.productClaim.create({
    data: {
      productId,
      companyId,
      userId,
      evidence: parsed.value.evidence,
      trademarkNumber: parsed.value.trademarkNumber,
      trademarkOffice: parsed.value.trademarkOffice,
      trademarkUrl: parsed.value.trademarkUrl,
      brandDomain: parsed.value.brandDomain,
    },
    select: { id: true },
  });
  await ensureCase({
    subjectType: "PRODUCT_CLAIM",
    subjectId: claim.id,
    // Название предприятия, а не его id: заголовок дела читает человек в очереди
    // (поймано живым прогоном — в плитке стоял cuid).
    title: `${product.name} — ${company.displayName}`,
    applicantUserId: userId,
  });
  await logCompanyAction({ companyId, actorUserId: userId, action: "PRODUCT_CLAIM_SUBMITTED", subject: product.name });
  // Дело в очереди `products` решает платформа, но создатель паспорта обязан знать, что
  // у его карточки просят владение (ТЗ 9.1).
  await notifyPassportEvent({
    kind: "claim_requested",
    companyId: product.createdByCompanyId,
    productId,
    productName: product.name,
    number: product.slug,
    actor: company.displayName,
    excludeUserId: userId,
  });
  return { ok: true as const, id: claim.id };
}

/** Решение по предложению правки принимает хозяин паспорта. */
export async function decideRevision(companyId: string, revisionId: string, accept: boolean, reason?: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const revision = await prisma.productRevision.findUnique({
    where: { id: revisionId },
    select: { id: true, productId: true, status: true, patch: true },
  });
  if (!revision) return fail("not_found");
  if (revision.status !== "PENDING") return fail("not_pending");

  const [company, product] = await Promise.all([
    editorCompany(companyId, userId),
    prisma.product.findUnique({ where: { id: revision.productId } }),
  ]);
  if (!product) return fail("not_found");
  // Решает только хозяин: у паспорта без хозяина предложений не бывает.
  if (product.ownerCompanyId !== companyId) return fail("forbidden");
  if (editKind(product, company, null) !== "direct") return fail("forbidden");

  if (!accept) {
    const note = (reason ?? "").trim();
    if (note.length < 3) return fail("reason_required");
    await prisma.productRevision.update({
      where: { id: revisionId },
      data: { status: "REJECTED", decidedById: userId, decidedAt: new Date(), reason: note },
    });
    await logCompanyAction({ companyId, actorUserId: userId, action: "PRODUCT_REVISION_DECIDED", subject: product.name, meta: { accepted: false, reason: note } });
    return { ok: true as const, applied: 0 };
  }

  const patch = Array.isArray(revision.patch) ? (revision.patch as { field: string; after: unknown }[]) : [];
  const changes = patch
    .filter((p) => (TRACKED_FIELDS as readonly string[]).includes(p.field))
    .map((p) => ({ field: p.field, before: (product as unknown as Record<string, unknown>)[p.field] ?? null, after: p.after }));
  if (changes.length === 0) return fail("empty_patch");

  await applyProductFields(revision.productId, companyId, userId, changes, null);
  await prisma.productRevision.update({
    where: { id: revisionId },
    data: { status: "ACCEPTED", decidedById: userId, decidedAt: new Date() },
  });
  await logCompanyAction({ companyId, actorUserId: userId, action: "PRODUCT_REVISION_DECIDED", subject: product.name, meta: { accepted: true, applied: changes.length } });
  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  return { ok: true as const, applied: changes.length };
}

/** Автор может забрать своё предложение, пока хозяин не ответил. */
export async function withdrawRevision(companyId: string, revisionId: string) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const revision = await prisma.productRevision.findUnique({
    where: { id: revisionId },
    select: { id: true, companyId: true, status: true },
  });
  if (!revision) return fail("not_found");
  if (revision.companyId !== companyId) return fail("forbidden");
  if (revision.status !== "PENDING") return fail("not_pending");
  const company = await editorCompany(companyId, userId);
  if (!company || !can(company.permissions, "products", "EDIT")) return fail("forbidden");

  await prisma.productRevision.update({
    where: { id: revisionId },
    data: { status: "WITHDRAWN", decidedAt: new Date() },
  });
  await logCompanyAction({ companyId, actorUserId: userId, action: "PRODUCT_REVISION_WITHDRAWN", subject: revisionId });
  return { ok: true as const };
}

/**
 * Что показать на последнем шаге мастера (слайс DK): готов ли паспорт к публикации, чего
 * не хватает и нет ли похожих. Те же функции, что у страницы публикации
 * (`publishReadiness`, `findSimilarProducts`) — второго правила готовности не заводим.
 */
export async function publishPreflight(companyId: string, productId: string, localeRaw?: unknown) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const [company, product] = await Promise.all([
    editorCompany(companyId, userId),
    prisma.product.findFirst({ where: { id: productId, deletedAt: null } }),
  ]);
  if (!product) return fail("not_found");
  // Чужой черновик этот ответ не описывает: снаружи его нет вовсе (решение DH).
  if (!product.publishedAt && stewardCompanyId(product) !== companyId) return fail("not_found");
  // Вариант своей подписи не требует: он уходит в облако вместе с моделью (слайс DT).
  if (product.parentId) return fail("variant_follows_parent");

  const readiness = publishReadiness(levelInputOf(product, await liveAttestationCount(product.id)));
  const similar = product.publishedAt
    ? []
    : await findSimilarProducts({ name: product.name, brand: product.brand, excludeId: product.id });
  // Записанная ИИ-проверка — чтением, а не вызовом: окно публикации не должно стоить
  // денег само по себе (правило BH «страницу не рисует сетевой запрос»).
  const ai = await readStoredCheck(product, pickLocale(localeRaw));
  return {
    ok: true as const,
    slug: product.slug,
    published: product.publishedAt !== null,
    ready: readiness.ready,
    missing: readiness.missing,
    canSign: editKind(product, company, null) === "direct" && stewardCompanyId(product) === companyId,
    similar: similar.map((r) => ({ id: r.id, slug: r.slug, name: r.name, brand: r.brand })),
    ai: ai
      ? {
          verdict: ai.verdict,
          findings: ai.findings,
          note: ai.note,
          stale: !ai.fresh,
          checkedAt: ai.checkedAt.toISOString(),
        }
      : null,
  };
}

/**
 * Публикация паспорта в облако Trientes (ТЗ WPP 9.1), слайс DH.
 *
 * Подписывает **сам продавец**: модерации у паспорта нет и тут (решение BB не
 * отменяется). Отметка согласия обязательна, её версия и время пишутся в саму строку, а
 * экран до нажатия говорит, что вернуть паспорт в черновик нельзя: к нему уже могут
 * подключиться другие продавцы, и снятие — это надзор платформы, а не кнопка продавца.
 */
export async function publishProduct(
  companyId: string,
  productId: string,
  consent: boolean,
  localeRaw?: unknown,
) {
  const userId = await requireUser();
  if (!userId) return fail("unauth");
  const [company, product] = await Promise.all([
    editorCompany(companyId, userId),
    prisma.product.findUnique({ where: { id: productId } }),
  ]);
  if (!product || product.deletedAt) return fail("not_found");
  // Публикует та команда, которая черновик и завела: снаружи его нет, и чужой об нём не
  // знает — но серверное действие вызывается прямым запросом (дыра, найденная в BA).
  const steward = stewardCompanyId(product);
  if (steward !== companyId) return fail("forbidden");
  if (editKind(product, company, null) !== "direct") return fail("forbidden");
  if (product.publishedAt) return fail("already_published");
  if (product.parentId) return fail("variant_follows_parent");
  if (!consent) return fail("consent_required");

  const readiness = publishReadiness(levelInputOf(product, await liveAttestationCount(product.id)));
  if (!readiness.ready) return { ok: false as const, reason: "incomplete" as const, missing: readiness.missing };

  // Запрещённая группа держит публикацию (ТЗ WPP 12.4, слайс EH). Черновик при этом
  // остаётся: данные его, пусть лежат — снаружи их всё равно нет.
  const banned = hasBanned(product.restrictions);
  if (banned) return { ok: false as const, reason: "restricted_banned" as const };

  // ИИ-проверка на публикации обязательна (ТЗ WPP 13.1). Платим только за изменившийся
  // вход: проверил кнопкой и опубликовал — это один вызов, а не два (кэш по отпечатку).
  const locale = pickLocale(localeRaw);
  const usedToday = await prisma.companyActionLog.count({
    where: { companyId, action: "PRODUCT_AI_CHECKED", createdAt: { gte: dayAgo() } },
  });
  const ai = await ensureAiCheck({ product, locale, userId, usedToday }).catch((err) => {
    // Сбой нашего же кода проверки публикацию не роняет: он означает «не проверено», а
    // запирать дверь из-за своей ошибки — худший из исходов (правило AR).
    console.error("[product-ai] check failed:", err);
    return { outcome: { verdict: "UNCHECKED" as const, findings: [], note: "internal", model: "none" }, cached: false };
  });
  if (!ai.cached) {
    await logCompanyAction({
      companyId,
      actorUserId: userId,
      action: "PRODUCT_AI_CHECKED",
      subject: product.name,
      meta: { verdict: ai.outcome.verdict, findings: ai.outcome.findings.length, note: ai.outcome.note, onPublish: true },
    });
  }
  // Запрет — единственный исход, который держит публикацию. «Нужен человек» и «не
  // проверено» публикацию пропускают и зовут модератора: паспорт заводит залистованное
  // предприятие, уже прошедшее живого человека, а у модератора есть кнопка снятия (§ 2.2).
  if (blocksPublication(ai.outcome.verdict)) {
    return { ok: false as const, reason: "ai_blocked" as const, findings: ai.outcome.findings };
  }

  const now = new Date();
  await prisma.$transaction([
    prisma.product.update({
      where: { id: productId },
      data: { publishedAt: now, publishedById: userId, publishConsentVersion: PUBLISH_CONSENT_VERSION },
    }),
    // Черновые варианты уходят в облако той же подписью: она дана модели и её общим
    // полям, а вариант добавляет к ним значения осей, штрихкод и фото (ТЗ 12.2 говорит
    // то же про пакет — одно предупреждение и одна подпись). Из этого же следует
    // инвариант «родитель опубликован не меньше варианта».
    prisma.product.updateMany({
      where: { parentId: productId, publishedAt: null, deletedAt: null },
      data: { publishedAt: now, publishedById: userId, publishConsentVersion: PUBLISH_CONSENT_VERSION },
    }),
    // Факт публикации — строка неизменяемой истории: через год должно читаться, кто
    // отдал паспорт в общее облако и когда — и с каким исходом ИИ-проверки.
    prisma.productEdit.create({
      data: {
        productId,
        companyId,
        userId,
        field: "published",
        after: { consentVersion: PUBLISH_CONSENT_VERSION, aiVerdict: ai.outcome.verdict } as never,
      },
    }),
  ]);

  if (callsModerator(ai.outcome.verdict)) {
    await notifyStaffAboutAiCheck(product.id, product.name, ai.outcome, product.slug);
  }

  await logCompanyAction({
    companyId,
    actorUserId: userId,
    action: "PRODUCT_PUBLISHED",
    subject: product.name,
    meta: { slug: product.slug, consentVersion: PUBLISH_CONSENT_VERSION },
  });
  // Нажавшему не пишем — номер он видит на экране; остальные владельцы должны знать, что
  // паспорт предприятия ушёл в общее облако.
  await notifyPassportEvent({
    kind: "published",
    companyId,
    productId,
    productName: product.name,
    number: product.slug,
    excludeUserId: userId,
  });
  revalidatePath("/[locale]/products", "page");
  revalidatePath(`/[locale]/product/${product.slug}`, "page");
  return { ok: true as const, slug: product.slug, publishedAt: now.toISOString() };
}
