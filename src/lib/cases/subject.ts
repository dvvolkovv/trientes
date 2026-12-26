import { prisma } from "@/lib/prisma";
import type { CaseSubjectType } from "@prisma/client";
import { independentReporters } from "@/lib/points/report-rules";
import { parseChanges } from "@/lib/company-edit";
import { adDiff, readPendingPayload } from "@/lib/ads/moderation";
import { checkBrandDomain, type BrandDomainCheck } from "@/lib/products/claim-proof";
import { domainMatches } from "@/lib/claims/domain-subject";

export type SubjectField = { label: string; value: string };
export type SubjectSummary = {
  title: string;
  applicantUserId: string | null;
  /** Куда смотреть сам объект на публичной стороне, если он там есть. */
  href: string | null;
  fields: SubjectField[];
};

function day(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function text(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  return String(v);
}

/** Сверка домена заявки с сайтом бренда в паспорте, словами (слайс FC). */
function brandDomainNote(check: BrandDomainCheck): string {
  switch (check.kind) {
    case "no_claim_domain":
      return "no domain claimed";
    case "no_passport_domain":
      return `the passport has no brand site to compare with ${check.claimed}`;
    case "mismatch":
      return `differs: claim ${check.claimed}, passport ${check.passport}`;
    case "match":
      return `matches the passport brand site (${check.match}): ${check.passport}`;
  }
}

/**
 * Доказал ли заявитель этот домен письмом (слайс CI): есть ли у него принятое
 * приглашение одобренной заявки, чей доказанный домен сходится с названным.
 * Это и есть настоящее доказательство — подпись письма проверял наш сервер.
 */
async function provenDomainInvite(
  userId: string,
  brandDomain: string,
): Promise<{ domain: string; proofKind: string; at: Date } | false> {
  const invites = await prisma.domainClaimInvite.findMany({
    where: { acceptedById: userId, acceptedAt: { not: null }, claim: { status: "APPROVED" } },
    select: { acceptedAt: true, claim: { select: { provedDomain: true, proofKind: true } } },
    orderBy: { acceptedAt: "desc" },
    take: 50,
  });
  for (const invite of invites) {
    if (domainMatches(invite.claim.provedDomain, brandDomain) !== null) {
      return {
        domain: invite.claim.provedDomain,
        proofKind: invite.claim.proofKind,
        at: invite.acceptedAt as Date,
      };
    }
  }
  return false;
}

export async function loadSubject(
  subjectType: CaseSubjectType,
  subjectId: string,
): Promise<SubjectSummary | null> {
  switch (subjectType) {
    // Письмо с домена: «объект» заявки — сама заявка, и смотреть в ней нужно
    // доказательство и цели (раздел «Письмо с домена»), а не поля формы.
    case "DOMAIN_CLAIM": {
      const claim = await prisma.domainClaim.findUnique({
        where: { id: subjectId },
        select: {
          provedDomain: true,
          fromAddress: true,
          proofKind: true,
          matchKind: true,
          targets: { select: { subjectName: true, selected: true, owned: true } },
        },
      });
      if (!claim) return null;
      return {
        title: claim.provedDomain,
        // Учётной записи у отправителя нет: переписка идёт письмами.
        applicantUserId: null,
        href: null,
        fields: [
          { label: "provedDomain", value: claim.provedDomain },
          { label: "sender", value: claim.fromAddress },
          { label: "proofKind", value: claim.proofKind },
          { label: "matchKind", value: claim.matchKind },
          {
            label: "targets",
            value:
              claim.targets.length === 0
                ? "—"
                : claim.targets
                    .map((t) => `${t.subjectName}${t.owned ? " (owned)" : t.selected ? " ✓" : ""}`)
                    .join(", "),
          },
        ],
      };
    }
    // Жалоба правообладателя: «объект» дела — сама жалоба, и смотреть в ней надо
    // довод о правах и то, где стоял материал (слайс EK).
    case "MEDIA_CLAIM": {
      const claim = await prisma.mediaClaim.findUnique({
        where: { id: subjectId },
        select: {
          path: true,
          basis: true,
          status: true,
          claimantName: true,
          claimantEmail: true,
          claimantOrg: true,
          asset: { select: { surface: true, kind: true, uploaderUserId: true } },
        },
      });
      if (!claim) return null;
      return {
        title: claim.path.slice(claim.path.lastIndexOf("/") + 1),
        // Разговор идёт с загрузившим: заявителю жалобы мы не пишем (правило AQ).
        applicantUserId: claim.asset?.uploaderUserId ?? null,
        href: null,
        fields: [
          { label: "path", value: claim.path },
          { label: "basis", value: claim.basis },
          { label: "claimant", value: `${claim.claimantName} <${claim.claimantEmail}>` },
          { label: "claimantOrg", value: text(claim.claimantOrg) },
          { label: "surface", value: claim.asset ? `${claim.asset.surface}/${claim.asset.kind}` : "—" },
          { label: "status", value: claim.status },
        ],
      };
    }
    case "COMPANY":
    case "KYB": {
      const c = await prisma.company.findUnique({ where: { id: subjectId } });
      if (!c) return null;
      return {
        title: c.displayName,
        applicantUserId: c.ownerUserId,
        href: `/en/companies/${c.id}`,
        fields: [
          { label: "legalName", value: text(c.legalName) },
          { label: "country", value: text(c.country) },
          { label: "city", value: text(c.city) },
          {
            label: "address",
            value: text(c.address ?? `${c.street ?? ""} ${c.houseNumber ?? ""}`.trim()),
          },
          { label: "email", value: text(c.email) },
          { label: "phone", value: text(c.phone) },
          { label: "website", value: text(c.website) },
        ],
      };
    }
    case "POINT": {
      const p = await prisma.companyPoint.findUnique({
        where: { id: subjectId },
        include: { company: { select: { displayName: true, ownerUserId: true } } },
      });
      if (!p) return null;
      return {
        title: p.name,
        applicantUserId: p.company?.ownerUserId ?? null,
        href: null,
        fields: [
          { label: "company", value: text(p.company?.displayName) },
          { label: "type", value: p.type },
          { label: "country", value: text(p.countryCode) },
          { label: "address", value: text(p.address) },
          {
            label: "coords",
            value: p.lat !== null && p.lon !== null ? `${p.lat}, ${p.lon}` : "—",
          },
          // Заявка на чужую точку зеркала BTC Map — это другой разговор, чем
          // новая точка: проверяющий должен видеть, что место на карте уже
          // есть и предприятие забирает именно его.
          ...(p.osmId
            ? [
                { label: "claims BTC Map point", value: p.osmId },
                {
                  label: "openstreetmap",
                  value: `https://www.openstreetmap.org/${p.osmId.replace(":", "/")}`,
                },
              ]
            : []),
        ],
      };
    }
    case "COIN_CARD": {
      const card = await prisma.coinCard.findUnique({ where: { id: subjectId } });
      if (!card) return null;
      return {
        title: `${card.name} (${card.symbol})`,
        applicantUserId: card.stewardUserId,
        href: `/en/cards/${card.slug}`,
        fields: [
          { label: "symbol", value: card.symbol },
          { label: "completeness", value: `${card.completeness}%` },
          { label: "trust", value: card.trust },
          { label: "tagline", value: text(card.tagline) },
        ],
      };
    }
    case "EXCHANGE": {
      const e = await prisma.registeredExchange.findUnique({ where: { id: subjectId } });
      if (!e) return null;
      return {
        title: e.displayName,
        applicantUserId: e.ownerUserId,
        href: null,
        fields: [{ label: "legalName", value: text(e.legalName) }],
      };
    }
    case "FINTECH": {
      const f = await prisma.fintechCompany.findUnique({ where: { id: subjectId } });
      if (!f) return null;
      return {
        title: f.displayName,
        applicantUserId: f.ownerUserId ?? null,
        href: null,
        fields: [{ label: "legalName", value: text(f.legalName) }],
      };
    }
    case "COIN_REQUEST": {
      const r = await prisma.coinRequest.findUnique({ where: { id: subjectId } });
      if (!r) return null;
      return {
        title: `${r.name} (${r.symbol})`,
        applicantUserId: r.userId,
        href: null,
        fields: [
          { label: "symbol", value: r.symbol },
          { label: "coingeckoId", value: text(r.coingeckoId) },
          { label: "reason", value: r.reason },
        ],
      };
    }
    case "COMPANY_AD": {
      const ad = await prisma.companyAd.findUnique({
        where: { id: subjectId },
        include: {
          company: {
            select: {
              id: true, displayName: true, legalName: true, ownerUserId: true,
              kybStatus: true, registrationNumber: true, country: true, suspendedAt: true,
            },
          },
          _count: { select: { documents: true } },
        },
      });
      if (!ad) return null;
      const pending = readPendingPayload(ad.pendingPayload);
      return {
        title: ad.title,
        // Разговор ведётся с владельцем предприятия: материал мог завести
        // маркетолог, но отвечает за сказанное владелец.
        applicantUserId: ad.company.ownerUserId,
        href: `/en/ad/${ad.id}`,
        fields: [
          { label: "company", value: ad.company.displayName },
          // «Мы понимаем, кто за этим стоит» — просьба владельца дословно: лицо,
          // номер регистрации и состояние проверки стоят там, где принимается
          // решение, а не на другом экране.
          { label: "legalName", value: text(ad.company.legalName) },
          { label: "registrationNumber", value: text(ad.company.registrationNumber) },
          { label: "country", value: text(ad.company.country) },
          { label: "kyb", value: text(ad.company.kybStatus) },
          { label: "suspended", value: ad.company.suspendedAt ? day(ad.company.suspendedAt) : "—" },
          { label: "adKind", value: ad.kind },
          { label: "language", value: ad.language },
          { label: "mediaKind", value: ad.mediaKind },
          { label: "voice", value: ad.audioUrl ? (ad.audioGenerated ? "trientes" : "own") : "—" },
          { label: "promoCode", value: text(ad.promoCode) },
          {
            label: "window",
            value: ad.startsAt || ad.endsAt
              ? `${ad.startsAt ? day(ad.startsAt) : "…"} — ${ad.endsAt ? day(ad.endsAt) : "…"}`
              : "—",
          },
          { label: "event", value: ad.eventAt ? `${day(ad.eventAt)}${ad.eventEndAt ? ` — ${day(ad.eventEndAt)}` : ""}` : "—" },
          { label: "place", value: text([ad.placeName, ad.placeAddress].filter(Boolean).join(", ") || null) },
          { label: "action", value: ad.action },
          { label: "documents", value: String(ad._count.documents) },
          // Правка ждущего слепка — это другой разговор, чем первая публикация, и
          // проверяющий должен видеть разницу сразу, а не искать её глазами.
          { label: "pendingChanges", value: pending ? String(adDiff(ad, pending as unknown as Record<string, unknown>).length) : "—" },
        ],
      };
    }
    case "COMPANY_REVISION": {
      const rev = await prisma.companyRevision.findUnique({
        where: { id: subjectId },
        include: { company: { select: { id: true, displayName: true, ownerUserId: true, kybStatus: true } } },
      });
      if (!rev) return null;
      const changes = parseChanges(rev.changes);
      const docs = Array.isArray(rev.documents) ? rev.documents : [];
      return {
        title: rev.company.displayName,
        // Разговор по правке ведётся с владельцем предприятия: автором может быть
        // сотрудник, но отвечать за карточку перед нами владелец.
        applicantUserId: rev.company.ownerUserId,
        href: `/en/companies/${rev.company.id}`,
        fields: [
          { label: "company", value: rev.company.displayName },
          { label: "kyb", value: text(rev.company.kybStatus) },
          // Было → стало по каждому полю: проверяющий решает именно про изменение,
          // а не про предприятие целиком.
          ...changes.map((c) => ({ label: c.field, value: `${c.before ?? "—"} → ${c.after ?? "—"}` })),
          { label: "documents", value: String(docs.length) },
        ],
      };
    }
    case "PRODUCT_CLAIM": {
      const claim = await prisma.productClaim.findUnique({
        where: { id: subjectId },
        include: {
          company: { select: { displayName: true, ownerUserId: true, kybStatus: true } },
          product: {
            select: {
              name: true,
              slug: true,
              gtin: true,
              brand: true,
              brandWebsite: true,
              ownerCompanyId: true,
            },
          },
        },
      });
      if (!claim) return null;
      // Доказательства прав на бренд (ТЗ 13А.3, слайс FC). Два разных факта, и
      // путать их нельзя: сверка домена заявки с сайтом бренда в паспорте — это
      // сверка двух заявлений, а подтверждение письмом — настоящее
      // доказательство (подпись DKIM проверял наш сервер, ссылку мы отправляли
      // на адрес того же домена).
      const domainCheck = checkBrandDomain(claim.brandDomain, claim.product.brandWebsite);
      const provenByEmail =
        claim.brandDomain === null
          ? null
          : await provenDomainInvite(claim.userId, claim.brandDomain);
      return {
        title: claim.product.name,
        applicantUserId: claim.userId,
        href: `/en/product/${claim.product.slug}`,
        fields: [
          { label: "company", value: text(claim.company?.displayName) },
          { label: "kyb", value: text(claim.company?.kybStatus) },
          { label: "brand", value: text(claim.product.brand) },
          { label: "gtin", value: text(claim.product.gtin) },
          // Паспорт, у которого хозяин уже есть, второй заявке не достаётся: решающий
          // должен видеть это до того, как нажмёт «одобрить».
          { label: "alreadyOwned", value: claim.product.ownerCompanyId ? "yes" : "no" },
          {
            label: "trademark",
            value:
              claim.trademarkNumber === null
                ? "—"
                : `${claim.trademarkNumber} · ${text(claim.trademarkOffice)}`,
          },
          { label: "trademarkUrl", value: text(claim.trademarkUrl) },
          { label: "brandDomain", value: text(claim.brandDomain) },
          { label: "brandDomainCheck", value: brandDomainNote(domainCheck) },
          {
            label: "domainProvenByEmail",
            value:
              provenByEmail === null
                ? "no domain claimed"
                : provenByEmail === false
                  ? "no — only the applicant's word"
                  : `yes — ${provenByEmail.proofKind}, ${provenByEmail.at.toISOString().slice(0, 10)}, ${provenByEmail.domain}`,
          },
          { label: "evidence", value: claim.evidence.slice(0, 500) },
        ],
      };
    }
    case "PRODUCT_REPORT": {
      const p = await prisma.product.findUnique({
        where: { id: subjectId },
        include: { ownerCompany: { select: { displayName: true, ownerUserId: true } } },
      });
      if (!p) return null;
      const reports = await prisma.productReport.findMany({
        where: { productId: p.id },
        select: { reason: true, reporterUserId: true, reporterIpHash: true, createdAt: true, comment: true },
        orderBy: { createdAt: "desc" },
      });
      const byReason = new Map<string, number>();
      for (const r of reports) byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + 1);
      return {
        // Разговор по делу ведётся с хозяином паспорта, если он есть: с жалобщиком
        // переписки нет (то же решение, что у жалоб на точки).
        title: p.name,
        applicantUserId: p.ownerCompany?.ownerUserId ?? null,
        href: `/en/product/${p.slug}`,
        fields: [
          { label: "owner", value: text(p.ownerCompany?.displayName) },
          { label: "reports", value: String(reports.length) },
          { label: "independent", value: String(independentReporters(reports, new Date())) },
          {
            label: "reasons",
            value: [...byReason.entries()].map(([k, n]) => `${k}×${n}`).join(", ") || "—",
          },
          { label: "gtin", value: text(p.gtin) },
          { label: "lastComment", value: text(reports.find((r) => r.comment)?.comment) },
          { label: "suspended", value: p.suspendedAt ? day(p.suspendedAt) : "—" },
        ],
      };
    }
    case "POINT_REPORT": {
      const p = await prisma.companyPoint.findUnique({
        where: { id: subjectId },
        include: { company: { select: { displayName: true, ownerUserId: true } } },
      });
      if (!p) return null;
      const reports = await prisma.pointReport.findMany({
        where: { pointId: p.id },
        select: { reason: true, reporterUserId: true, reporterIpHash: true, createdAt: true },
      });
      const byReason = new Map<string, number>();
      for (const r of reports) byReason.set(r.reason, (byReason.get(r.reason) ?? 0) + 1);
      return {
        // Переписку по делу ведём с предприятием, а не с жалобщиком: с анонимом
        // диалога нет (так в спеке).
        title: p.name,
        applicantUserId: p.company?.ownerUserId ?? null,
        href: null,
        fields: [
          { label: "company", value: text(p.company?.displayName) },
          { label: "reports", value: String(reports.length) },
          { label: "independent", value: String(independentReporters(reports, new Date())) },
          {
            label: "reasons",
            value: [...byReason.entries()].map(([k, n]) => `${k}×${n}`).join(", ") || "—",
          },
          { label: "address", value: text(p.address) },
          { label: "underReview", value: p.underReviewAt ? day(p.underReviewAt) : "—" },
          { label: "suspended", value: p.suspendedAt ? day(p.suspendedAt) : "—" },
        ],
      };
    }
    // Обращение в поддержку (слайс GY): «объект» — само обращение, и смотреть в нём
    // нужно тему и слова человека. Публичной стороны у него нет вовсе, поэтому
    // `href: null`.
    case "SUPPORT": {
      const ticket = await prisma.supportTicket.findUnique({
        where: { id: subjectId },
        select: {
          topic: true,
          body: true,
          locale: true,
          createdAt: true,
          userId: true,
          user: { select: { username: true } },
          company: { select: { displayName: true } },
        },
      });
      if (!ticket) return null;
      return {
        title: `${ticket.topic}: ${ticket.body.replace(/\s+/g, " ").trim().slice(0, 80)}`,
        applicantUserId: ticket.userId,
        href: null,
        fields: [
          { label: "topic", value: ticket.topic },
          { label: "applicant", value: ticket.user?.username ? `@${ticket.user.username}` : "—" },
          { label: "company", value: text(ticket.company?.displayName) },
          { label: "locale", value: ticket.locale },
          { label: "sent", value: day(ticket.createdAt) },
        ],
      };
    }
    // Спор о возврате (слайс HN): «объект» — сама заявка, и смотреть в ней нужно чек,
    // причину, срок ответа и то, что ответил продавец. Публичной стороны у заявки нет
    // вовсе, поэтому `href: null`: чек — предъявитель, и ссылка на него из дела открывала
    // бы чужой документ всякому, кто дело видит.
    case "RETURN_DISPUTE": {
      const req = await prisma.returnRequest.findUnique({
        where: { id: subjectId },
        select: {
          reason: true,
          comment: true,
          requestedAt: true,
          respondBy: true,
          decision: true,
          decisionNote: true,
          decidedAt: true,
          disputeOpenedAt: true,
          buyerUserId: true,
          buyerUser: { select: { username: true } },
          company: { select: { displayName: true, legalName: true } },
          sale: { select: { number: true, total: true, currency: true, status: true, termsVersion: true } },
        },
      });
      if (!req) return null;
      const company = req.company.displayName ?? req.company.legalName;
      return {
        title: `${company}: #${req.sale.number}`,
        applicantUserId: req.buyerUserId,
        href: null,
        fields: [
          { label: "receipt", value: `#${req.sale.number} · ${Number(req.sale.total)} ${req.sale.currency}` },
          { label: "seller", value: company },
          { label: "buyer", value: req.buyerUser?.username ? `@${req.buyerUser.username}` : "—" },
          { label: "reason", value: req.reason },
          { label: "requested", value: day(req.requestedAt) },
          { label: "respondBy", value: day(req.respondBy) },
          { label: "sellerAnswer", value: req.decision ?? "—" },
          { label: "disputeOpened", value: req.disputeOpenedAt ? day(req.disputeOpenedAt) : "—" },
          { label: "termsVersion", value: req.sale.termsVersion ? `v${req.sale.termsVersion}` : "—" },
          { label: "saleStatus", value: req.sale.status },
        ],
      };
    }
    // Сигнал AML (слайс IV): «объект» — сам сигнал, а смотреть в нём нужно его числа и
    // предприятие. Ссылка ведёт на экран надзора, где снимают предприятие (AR).
    case "AML_SIGNAL": {
      const sig = await prisma.amlSignal.findUnique({
        where: { id: subjectId },
        select: {
          kind: true,
          facts: true,
          windowKey: true,
          outcome: true,
          createdAt: true,
          company: {
            select: { id: true, displayName: true, legalName: true, createdAt: true, kybStatus: true, countryCode: true, status: true },
          },
        },
      });
      if (!sig) return null;
      const facts = (sig.facts ?? {}) as Record<string, unknown>;
      return {
        title: `${sig.kind}: ${sig.company.displayName}`,
        applicantUserId: null,
        href: `/en/admin/companies/${sig.company.id}`,
        fields: [
          { label: "signal", value: sig.kind },
          { label: "company", value: `${sig.company.displayName} (${sig.company.legalName})` },
          { label: "companySince", value: day(sig.company.createdAt) },
          { label: "kyb", value: String(sig.company.kybStatus ?? "—") },
          { label: "country", value: text(sig.company.countryCode) },
          ...Object.entries(facts).map(([label, value]) => ({ label, value: value === null ? "—" : String(value) })),
          { label: "raised", value: day(sig.createdAt) },
          { label: "outcome", value: sig.outcome ?? "—" },
        ],
      };
    }
    // Смена кошелька (слайс IZ): «объект» — сама просьба. Смотреть в ней нужно, откуда и
    // куда уходят деньги, и признаки захвата: свежую смену почты, вход кодом восстановления.
    case "PAYOUT_CHANGE": {
      const ch = await prisma.payoutChange.findUnique({
        where: { id: subjectId },
        select: {
          target: true, userId: true, companyId: true, fromLinkId: true, fromMerchantId: true, fromMerchantName: true,
          linkId: true, merchantId: true, merchantName: true, reason: true, status: true, cooldownUntil: true,
          risk: true, riskFacts: true, ip: true, userAgent: true, createdAt: true,
          user: { select: { username: true, email: true, phone: true, contactChangedAt: true, createdAt: true } },
          company: { select: { id: true, displayName: true, legalName: true, kybStatus: true } },
        },
      });
      if (!ch) return null;
      const why = Array.isArray((ch.riskFacts as { why?: unknown } | null)?.why)
        ? ((ch.riskFacts as { why: string[] }).why.join(", ") || "—")
        : "—";
      return {
        title: `${ch.fromMerchantName} → ${ch.merchantName}`,
        applicantUserId: ch.userId,
        href: ch.company ? `/en/admin/companies/${ch.company.id}` : null,
        fields: [
          { label: "target", value: ch.target },
          { label: "account", value: `@${ch.user.username ?? "—"}` },
          { label: "accountSince", value: day(ch.user.createdAt) },
          { label: "email", value: text(ch.user.email) },
          { label: "phone", value: text(ch.user.phone) },
          ...(ch.company
            ? [
                { label: "company", value: `${ch.company.displayName} (${ch.company.legalName})` },
                { label: "kyb", value: String(ch.company.kybStatus ?? "—") },
              ]
            : []),
          { label: "fromLink", value: `${ch.fromLinkId} · ${ch.fromMerchantName} (${ch.fromMerchantId})` },
          { label: "toLink", value: `${ch.linkId} · ${ch.merchantName} (${ch.merchantId})` },
          { label: "reason", value: ch.reason },
          { label: "risk", value: `${ch.risk} · ${why}` },
          { label: "contactChanged", value: ch.user.contactChangedAt ? day(ch.user.contactChangedAt) : "—" },
          { label: "requestedFrom", value: `${text(ch.ip)} · ${text(ch.userAgent)}` },
          { label: "requested", value: `${ch.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC` },
          { label: "cooldownUntil", value: `${ch.cooldownUntil.toISOString().slice(0, 16).replace("T", " ")} UTC` },
          { label: "status", value: ch.status },
        ],
      };
    }
  }
}
