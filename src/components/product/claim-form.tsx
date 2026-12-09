"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { submitProductClaim } from "@/app/actions/products";

export type ClaimCompany = { id: string; name: string };

/**
 * Заявка производителя: предприятие и доказательства прав на бренд (ТЗ 13А.3,
 * слайс FC).
 *
 * Выбор предприятия нужен потому, что у человека их бывает несколько, и молча
 * взять первое значило бы решить за него. Доказательства собираются по видам,
 * названным самим ТЗ, — иначе модератор отвечает «право на бренд доказано» по
 * одному абзацу слов. Документы в форму не принимаем: они идут вложениями в
 * нитку дела, где и приватны (решение § 2.2 спеки).
 */
export function ClaimProductForm({
  productId,
  companies,
  locale,
  /** Сайт бренда из самого паспорта: подставляем как подсказку, а не как факт. */
  brandWebsite,
}: {
  productId: string;
  companies: ClaimCompany[];
  locale: string;
  brandWebsite?: string | null;
}) {
  const t = useTranslations("products");
  const router = useRouter();
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "");
  const [evidence, setEvidence] = useState("");
  const [trademarkNumber, setTrademarkNumber] = useState("");
  const [trademarkOffice, setTrademarkOffice] = useState("");
  const [trademarkUrl, setTrademarkUrl] = useState("");
  const [brandDomain, setBrandDomain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-base md:text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";

  return (
    <div className="space-y-4">
      {companies.length > 1 ? (
        <label className="block space-y-1">
          <span className={label}>{t("claim.companyLabel")}</span>
          <select value={companyId} onChange={(e) => setCompanyId(e.target.value)} className={field}>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <label className="block space-y-1">
        <span className={label}>{t("claim.evidenceLabel")}</span>
        <textarea
          value={evidence}
          onChange={(e) => setEvidence(e.target.value)}
          rows={5}
          maxLength={2000}
          placeholder={t("claim.evidencePlaceholder")}
          className={field}
        />
      </label>

      <div className="space-y-3 rounded-md border border-hairline bg-card-alt p-3">
        <h2 className="text-[13px] font-semibold">{t("claim.proofTitle")}</h2>
        <p className="text-[12px] leading-snug text-muted">{t("claim.proofHint")}</p>

        <label className="block space-y-1">
          <span className={label}>{t("claim.trademarkNumber")}</span>
          <input
            value={trademarkNumber}
            onChange={(e) => setTrademarkNumber(e.target.value)}
            maxLength={40}
            placeholder={t("claim.trademarkNumberPlaceholder")}
            className={field}
          />
        </label>

        <label className="block space-y-1">
          <span className={label}>{t("claim.trademarkOffice")}</span>
          <input
            value={trademarkOffice}
            onChange={(e) => setTrademarkOffice(e.target.value)}
            maxLength={60}
            placeholder={t("claim.trademarkOfficePlaceholder")}
            className={field}
          />
        </label>

        <label className="block space-y-1">
          <span className={label}>{t("claim.trademarkUrl")}</span>
          <input
            value={trademarkUrl}
            onChange={(e) => setTrademarkUrl(e.target.value)}
            maxLength={500}
            inputMode="url"
            placeholder="https://euipo.europa.eu/…"
            className={field}
          />
        </label>

        <label className="block space-y-1">
          <span className={label}>{t("claim.brandDomain")}</span>
          <input
            value={brandDomain}
            onChange={(e) => setBrandDomain(e.target.value)}
            maxLength={120}
            placeholder={brandWebsite ? brandWebsite.replace(/^https?:\/\//, "") : "brand.example"}
            className={field}
          />
          <span className="block text-[11.5px] leading-snug text-muted">{t("claim.brandDomainHint")}</span>
        </label>

        <p className="text-[11.5px] leading-snug text-muted">{t("claim.documentsHint")}</p>
      </div>

      <button
        type="button"
        disabled={pending || !companyId}
        onClick={() => {
          setError(null);
          start(async () => {
            const r = await submitProductClaim(companyId, productId, {
              evidence,
              trademarkNumber,
              trademarkOffice,
              trademarkUrl,
              brandDomain,
            });
            if (r.ok) {
              router.push(`/${locale}/cabinet/companies/${companyId}/products`);
              router.refresh();
            } else {
              setError(r.reason);
            }
          });
        }}
        className="w-full h-12 rounded-md bg-accent text-accent-foreground text-sm font-medium disabled:opacity-50"
      >
        {pending ? t("claim.sending") : t("claim.submit")}
      </button>
      {error ? <p className="text-red-500 text-[13px]">{t(`claim.error.${error}`)}</p> : null}
    </div>
  );
}
