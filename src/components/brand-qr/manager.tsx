"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ADMIN_BUTTON_DANGER,
  ADMIN_BUTTON_SECONDARY,
  ADMIN_PILL,
  adminChoiceLook,
  saveButtonClass,
} from "@/lib/admin-ui";
import { QrCodeSvg } from "@/components/qr-button";
import {
  type BrandQr,
  BRAND_QR_PLAIN,
  LOGO_SIZES,
  MAX_QR_CAPTION,
  MIN_QR_CONTRAST,
  contrastWithWhite,
  isBranded,
  normalizeHex,
} from "@/lib/brand-qr";
import { clearBrandQr, saveBrandQr } from "@/app/actions/brand-qr";

type LogoChoice = "none" | "company" | "own";

/**
 * Настройка фирменного QR (слайс HD).
 *
 * Предпросмотр **живой и настоящий**: он рисуется тем же компонентом, что билет и
 * чек, на настоящей ссылке витрины — вторая сборка кода разошлась бы с первой
 * (урок BX). Контраст считается прямо в поле: продавец видит число до нажатия, а не
 * узнаёт об отказе после.
 *
 * Читаемость проверяет **сервер** независимым декодером на самых длинных ссылках
 * предприятия: в браузере декодеру делать нечего, а решение принимает дверь записи.
 */
export function BrandQrManager({
  companyId,
  locale,
  editable,
  brand,
  companyLogoUrl,
  ownLogoUrl,
  displayName,
  sample,
}: {
  companyId: string;
  locale: string;
  editable: boolean;
  brand: BrandQr;
  companyLogoUrl: string | null;
  ownLogoUrl: string | null;
  displayName: string;
  sample: string;
}) {
  const t = useTranslations("cabinetBrandQr");
  const [color, setColor] = useState(brand.color);
  const [cornerColor, setCornerColor] = useState(brand.cornerColor ?? "");
  const [logoSize, setLogoSize] = useState(brand.logoSize);
  const [caption, setCaption] = useState(brand.caption ?? "");
  const [own, setOwn] = useState(ownLogoUrl);
  const [logo, setLogo] = useState<LogoChoice>(
    brand.logoUrl === null ? "none" : ownLogoUrl ? "own" : companyLogoUrl ? "company" : "none",
  );
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);

  const logoUrl = logo === "none" ? null : logo === "own" ? own : companyLogoUrl;
  const preview: BrandQr = useMemo(
    () => ({
      color: normalizeHex(color) ?? BRAND_QR_PLAIN.color,
      cornerColor: normalizeHex(cornerColor),
      logoUrl,
      logoSize,
      caption: caption.trim() || null,
    }),
    [color, cornerColor, logoUrl, logoSize, caption],
  );
  const contrast = contrastWithWhite(preview.color);
  const tooLight = contrast < MIN_QR_CONTRAST;

  const dirty =
    preview.color !== brand.color ||
    preview.cornerColor !== brand.cornerColor ||
    (preview.logoUrl ?? null) !== (brand.logoUrl ?? null) ||
    preview.logoSize !== brand.logoSize ||
    (preview.caption ?? null) !== (brand.caption ?? null);

  function save() {
    setMsg(null);
    setError(null);
    start(async () => {
      const r = await saveBrandQr(companyId, {
        color: preview.color,
        cornerColor: cornerColor.trim() || null,
        logoSource: logo,
        logoSize,
        caption,
      });
      // о сохранении говорит сама кнопка («Всё сохранено»): вторая строка рядом была бы
      // тем же словом дважды (правило CV, решение GM)
      if (r.ok) setMsg(null);
      else setError(r.reason === "unreadable" ? t("error.unreadable") : t(`error.${r.reason}`));
    });
  }

  function clearAll() {
    setError(null);
    start(async () => {
      const r = await clearBrandQr(companyId);
      if (!r.ok) {
        setError(t(`error.${r.reason}`));
        return;
      }
      setColor(BRAND_QR_PLAIN.color);
      setCornerColor("");
      setCaption("");
      setLogo("none");
      setOwn(null);
      setMsg(t("cleared"));
      // кнопка снятия висит на серверном значении: без перерисовки она осталась бы у
      // того, кому снимать больше нечего (правило BI, живой прогон HD)
      router.refresh();
    });
  }

  async function uploadLogo(file: File) {
    setError(null);
    const body = new FormData();
    body.set("companyId", companyId);
    body.set("file", file);
    const res = await fetch("/api/business/qr-logo", { method: "POST", body });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; url?: string; error?: string } | null;
    if (!res.ok || !data?.url) {
      setError(t(`error.${data?.error ?? "upload"}`));
      return;
    }
    setOwn(data.url);
    setLogo("own");
  }

  const sizeLook = (v: keyof typeof LOGO_SIZES) => adminChoiceLook(null, logoSize === v);
  const logoLook = (v: LogoChoice) => adminChoiceLook(null, logo === v);

  return (
    <div className="space-y-6">
      <section className="rounded-[18px] border border-hairline bg-card p-4">
        <h2 className="text-[15px] font-semibold">{t("preview")}</h2>
        <div className="mt-3 flex justify-center">
          <div className="rounded-[14px] bg-white p-3">
            <QrCodeSvg text={sample} label={displayName} size={212} brand={preview} />
            {preview.caption ? (
              <p className="mt-2 max-w-[212px] text-center text-[11px] font-semibold leading-snug text-black break-words">
                {preview.caption}
              </p>
            ) : null}
          </div>
        </div>
        <p className="mt-3 text-center text-[12px] text-muted">{t("previewHint")}</p>
        <a
          href={`/api/business/qr-sticker?companyId=${companyId}&locale=${locale}`}
          className={`${ADMIN_BUTTON_SECONDARY} mt-3`}
          download
        >
          {t("download")}
        </a>
      </section>

      {editable ? (
        <>
          <section className="rounded-[18px] border border-hairline bg-card p-4 space-y-4">
            <div>
              <label className="block text-[13px] font-semibold" htmlFor="qr-color">
                {t("color")}
              </label>
              <div className="mt-2 flex items-center gap-2">
                <input
                  id="qr-color"
                  type="color"
                  value={normalizeHex(color) ?? "#000000"}
                  onChange={(e) => setColor(e.target.value)}
                  className="h-11 w-14 rounded-[12px] border border-hairline bg-card"
                />
                <input
                  type="text"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="h-11 min-w-0 flex-1 rounded-[12px] border border-hairline bg-card px-3 text-[16px]"
                  placeholder="#1a2b6d"
                />
              </div>
              <p className={`mt-1 text-[12px] ${tooLight ? "text-down" : "text-muted"}`}>
                {t("contrast", { value: contrast.toFixed(1), min: MIN_QR_CONTRAST })}
              </p>
            </div>

            <div>
              <label className="block text-[13px] font-semibold" htmlFor="qr-corner">
                {t("corner")}
              </label>
              <div className="mt-2 flex items-center gap-2">
                <input
                  id="qr-corner"
                  type="text"
                  value={cornerColor}
                  onChange={(e) => setCornerColor(e.target.value)}
                  className="h-11 min-w-0 flex-1 rounded-[12px] border border-hairline bg-card px-3 text-[16px]"
                  placeholder={t("cornerPlaceholder")}
                />
                {cornerColor ? (
                  <button type="button" onClick={() => setCornerColor("")} className={`${ADMIN_PILL} border-hairline text-muted`}>
                    {t("cornerClear")}
                  </button>
                ) : null}
              </div>
              <p className="mt-1 text-[12px] text-muted">{t("cornerHint")}</p>
            </div>

            <div>
              <p className="text-[13px] font-semibold">{t("logo")}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {(["none", "company", "own"] as LogoChoice[]).map((v) => {
                  const look = logoLook(v);
                  const disabled = (v === "company" && !companyLogoUrl) || (v === "own" && !own);
                  return (
                    <button
                      key={v}
                      type="button"
                      disabled={disabled}
                      onClick={() => setLogo(v)}
                      className={`${ADMIN_PILL} ${look.className} ${disabled ? "opacity-40" : ""}`}
                      style={look.style}
                    >
                      {t(`logoChoice.${v}`)}
                    </button>
                  );
                })}
              </div>
              {/* своя кнопка вместо системного поля: его подпись рисует браузер, и на
                  русском экране она остаётся английской (болезнь AU), а ширину её не унять */}
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadLogo(f);
                }}
              />
              <button type="button" onClick={() => fileRef.current?.click()} className={`${ADMIN_BUTTON_SECONDARY} mt-2`}>
                {t("logoUpload")}
              </button>
              <p className="mt-1 text-[12px] text-muted">{t("logoHint")}</p>
            </div>

            <div>
              <p className="text-[13px] font-semibold">{t("logoSize")}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {(Object.keys(LOGO_SIZES) as (keyof typeof LOGO_SIZES)[]).map((v) => {
                  const look = sizeLook(v);
                  return (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setLogoSize(v)}
                      className={`${ADMIN_PILL} ${look.className}`}
                      style={look.style}
                    >
                      {t(`logoSizeChoice.${v}`, { percent: Math.round(LOGO_SIZES[v] * 100) })}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[12px] text-muted">{t("logoSizeHint")}</p>
            </div>

            <div>
              <label className="block text-[13px] font-semibold" htmlFor="qr-caption">
                {t("caption")}
              </label>
              <input
                id="qr-caption"
                type="text"
                value={caption}
                maxLength={MAX_QR_CAPTION}
                onChange={(e) => setCaption(e.target.value)}
                className="mt-2 h-11 w-full rounded-[12px] border border-hairline bg-card px-3 text-[16px]"
                placeholder={t("captionPlaceholder")}
              />
            </div>
          </section>

          {error ? <p className="text-[13px] font-semibold text-down">{error}</p> : null}
          {!error && msg ? <p className="text-[13px] font-semibold text-up">{msg}</p> : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <button type="button" onClick={save} disabled={pending || !dirty} className={saveButtonClass(dirty)}>
              {dirty ? t("save") : t("allSaved")}
            </button>
            {isBranded(brand) ? (
              <button type="button" onClick={clearAll} disabled={pending} className={ADMIN_BUTTON_DANGER}>
                {t("clear")}
              </button>
            ) : null}
          </div>
        </>
      ) : (
        <p className="text-[13px] text-muted">{t("readOnly")}</p>
      )}
    </div>
  );
}
