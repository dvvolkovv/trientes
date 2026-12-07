import { getTranslations } from "next-intl/server";

/**
 * Раздел «Материал» в деле жалобы правообладателя (слайс EK).
 *
 * Проверяющий должен увидеть три вещи: сам материал, довод о правах с подписью и то,
 * где материал стоял. Решение принимается ниже, в общем разделе «Решение»: две двери к
 * одному решению означают, что правила четырёх глаз нет (правило AP).
 *
 * Кадр показывается из **карантина** через свой маршрут с проверкой права: по обычному
 * адресу файла больше нет, иначе «скрыт» не значило бы ничего.
 */
export type MediaClaimView = {
  id: string;
  path: string;
  basis: string;
  status: string;
  claimantName: string;
  claimantEmail: string;
  claimantOrg: string | null;
  statement: string;
  signature: string;
  createdAt: string;
  surface: string | null;
  uploader: string | null;
  consentVersion: string | null;
  refs: { kind: string; id: string }[];
  hasFile: boolean;
};

export async function CaseMediaClaim({ claim }: { claim: MediaClaimView }) {
  const t = await getTranslations("admin.case.media");
  const ext = (claim.path.split(".").pop() ?? "").toLowerCase();
  const image = ["png", "jpg", "jpeg", "webp"].includes(ext);
  const video = ext === "mp4";
  const audio = ["mp3", "m4a", "ogg", "wav"].includes(ext);
  const src = `/api/media-quarantine/${claim.id}`;

  return (
    <div className="space-y-4 text-[13px]">
      <div className="rounded-[12px] border border-hairline bg-subtle/40 p-3">
        <p className="font-semibold">{t("hiddenNow")}</p>
        <p className="mt-1 text-[12px] text-muted">{t("hiddenHint")}</p>
      </div>

      {claim.hasFile ? (
        <div className="space-y-1">
          <span className="text-[11px] uppercase tracking-[0.14em] text-muted">{t("material")}</span>
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={src} alt="" className="max-h-64 rounded-[12px] border border-hairline object-contain" />
          ) : video ? (
            <video src={src} controls className="max-h-64 w-full max-w-[420px] rounded-[12px]" />
          ) : audio ? (
            <audio src={src} controls className="w-full max-w-[420px]" />
          ) : (
            <a href={src} className="text-accent" target="_blank" rel="noopener noreferrer">
              {t("openFile")}
            </a>
          )}
        </div>
      ) : (
        <p className="text-[12px] text-muted">{t("noFile")}</p>
      )}

      <dl className="grid gap-2 sm:grid-cols-2">
        <div>
          <dt className="text-[11px] uppercase tracking-[0.14em] text-muted">{t("field.path")}</dt>
          <dd className="break-all">{claim.path}</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-[0.14em] text-muted">{t("field.basis")}</dt>
          <dd>{t(`basis.${claim.basis}`)}</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-[0.14em] text-muted">{t("field.claimant")}</dt>
          <dd>
            {claim.claimantName} &lt;{claim.claimantEmail}&gt;
            {claim.claimantOrg ? ` · ${claim.claimantOrg}` : ""}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-[0.14em] text-muted">{t("field.signature")}</dt>
          <dd>{claim.signature}</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-[0.14em] text-muted">{t("field.uploader")}</dt>
          {/* Загрузившего может не быть вовсе: материал старше реестра согласий. */}
          <dd>{claim.uploader ?? t("uploaderUnknown")}</dd>
        </div>
        <div>
          <dt className="text-[11px] uppercase tracking-[0.14em] text-muted">{t("field.consent")}</dt>
          <dd>{claim.consentVersion ?? t("noConsent")}</dd>
        </div>
      </dl>

      <div className="space-y-1">
        <span className="text-[11px] uppercase tracking-[0.14em] text-muted">{t("field.statement")}</span>
        <p className="whitespace-pre-line rounded-[12px] border border-hairline bg-card p-3">{claim.statement}</p>
      </div>

      <div className="space-y-1">
        <span className="text-[11px] uppercase tracking-[0.14em] text-muted">{t("field.where")}</span>
        {claim.refs.length === 0 ? (
          <p className="text-[12px] text-muted">{t("noRefs")}</p>
        ) : (
          <ul className="space-y-1">
            {claim.refs.map((r, i) => (
              <li key={`${r.kind}:${r.id}:${i}`} className="break-all">
                {t(`refs.${r.kind}`)} · <span className="text-muted">{r.id}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
