"use client";

import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { saveReview, deleteReview } from "@/app/actions/reviews";
import { ADMIN_BUTTON } from "@/lib/admin-ui";
import { MediaRightsConsent } from "@/components/media/rights-consent";

/**
 * Форма отзыва покупателя (слайс DM). Показывается **только** тому, у кого есть
 * подтверждённая покупка: право даёт факт в базе, а не слово автора (§ 2.1), поэтому
 * список продавцов приходит с сервера — браузер его не выбирает.
 *
 * Звёзды — те же, что у монеты (AX): целые, полузвёзд нет. Текст необязателен: оценка
 * без слов тоже отзыв.
 */
export type ReviewSeller = {
  companyId: string;
  companyName: string;
  /**
   * Преподаватель занятия, которого можно оценить (слайс FJ). Непусто только при двух
   * согласиях DD — имя приходит с сервера, браузер его не выбирает.
   */
  instructorName: string | null;
};

/**
 * Код отказа → слова. Список явный: `t()` по собранному ключу выдал бы человеку сам
 * ключ, если строки нет (та же болезнь, что код журнала на экране в BF).
 */
const REASONS = new Set([
  "not_purchased",
  "stars_invalid",
  "body_too_long",
  "too_many_photos",
  "already_replied",
  "product_unavailable",
  "instructor_not_rateable",
  "unauth",
]);

export function ReviewForm({
  productId,
  sellers,
  existing,
  locked,
}: {
  productId: string;
  sellers: readonly ReviewSeller[];
  existing: {
    id: string;
    companyId: string;
    stars: number;
    body: string | null;
    photos: { url: string }[];
    instructorStars: number | null;
  } | null;
  /** Ответ продавца уже стоит: правка меняет смысл сказанного под ней (правило BP). */
  locked: boolean;
}) {
  const t = useTranslations("products.reviews");
  const [companyId, setCompanyId] = useState(existing?.companyId ?? sellers[0]?.companyId ?? "");
  const [stars, setStars] = useState(existing?.stars ?? 0);
  const [body, setBody] = useState(existing?.body ?? "");
  const [photos, setPhotos] = useState<{ url: string }[]>(existing?.photos ?? []);
  /** Оценка преподавателя: ноль — «не оценивал», и наружу уходит `null`. */
  const [teacherStars, setTeacherStars] = useState(existing?.instructorStars ?? 0);
  /** Согласие на права (слайс EK): без него кадр не грузится и маршрут его не примет. */
  const [rights, setRights] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [pending, start] = useTransition();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const message = (reason: string) => (REASONS.has(reason) ? t(`errors.${reason}`) : t("errors.failed"));
  /** Преподаватель выбранного продавца: у каждого факта покупки он свой. */
  const teacher = sellers.find((s) => s.companyId === companyId)?.instructorName ?? null;

  const addPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    // Пачка, не влезающая в потолок, отвергается **до** загрузки: молчаливая потеря
    // кадров — дефект, пойманный живым прогоном CE.
    if (photos.length + files.length > 4) {
      setError(t("errors.too_many_photos"));
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    setError(null);
    setUploading(true);
    try {
      const next = [...photos];
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.set("productId", productId);
        form.set("file", file);
        form.set("rights", "1");
        const res = await fetch("/api/review-photo/upload", { method: "POST", body: form });
        const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
        if (!res.ok || !data.url) {
          setError(t(`errors.${data.error === "bad_type" ? "bad_type" : data.error === "too_large" ? "too_large" : "upload"}`));
          break;
        }
        next.push({ url: data.url });
      }
      setPhotos(next);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const submit = () => {
    setError(null);
    setSaved(false);
    start(async () => {
      const res = await saveReview({
        productId,
        companyId,
        stars,
        body,
        photos,
        // Поле уходит **только когда шкала была на экране**: студия могла снять
        // согласие DD, и тогда правка текста не должна молча стирать поставленную
        // прежде оценку (дефект, найденный живым прогоном).
        ...(teacher ? { instructorStars: teacherStars > 0 ? teacherStars : null } : {}),
      });
      if (res.ok) {
        setSaved(true);
        return;
      }
      setError(message(res.reason));
    });
  };

  const remove = () => {
    if (!existing) return;
    start(async () => {
      const res = await deleteReview(existing.id);
      if (!res.ok) setError(t("errors.failed"));
      else {
        setStars(0);
        setBody("");
        setPhotos([]);
        setTeacherStars(0);
        setSaved(true);
      }
    });
  };

  return (
    <div className="rounded-lg border border-hairline bg-card p-4">
      <p className="text-sm font-semibold mb-3">{existing ? t("formEditTitle") : t("formTitle")}</p>

      {sellers.length > 1 ? (
        <label className="block text-sm mb-3">
          <span className="text-muted block mb-1">{t("sellerLabel")}</span>
          <select
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            disabled={Boolean(existing)}
            className="w-full h-12 rounded-md border border-hairline bg-background px-3"
          >
            {sellers.map((s) => (
              <option key={s.companyId} value={s.companyId}>
                {s.companyName}
              </option>
            ))}
          </select>
        </label>
      ) : sellers[0] ? (
        <p className="text-sm text-muted mb-3">{t("sellerFixed", { company: sellers[0].companyName })}</p>
      ) : null}

      <div className="flex items-center gap-1 mb-3" role="group" aria-label={t("starsLabel")}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setStars(n)}
            disabled={locked}
            aria-label={t("starAria", { n })}
            className={`h-12 w-12 text-2xl leading-none ${n <= stars ? "text-accent" : "text-muted/40"}`}
          >
            ★
          </button>
        ))}
      </div>

      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        disabled={locked}
        rows={4}
        maxLength={2000}
        placeholder={t("bodyPlaceholder")}
        className="w-full rounded-md border border-hairline bg-background p-3 text-base mb-3"
      />

      {/* Вторая ось отзыва — оценка преподавателя (слайс FJ, решение C1). Шкала есть
          только там, где имя названо двумя согласиями DD: оценивать должность нельзя, а
          кнопка, за которой нет человека, — обманка (правило BI). Нажатие на
          поставленную звезду снимает оценку (приём AX). */}
      {teacher ? (
        <div className="mb-3 rounded-md border border-hairline p-3">
          <p className="text-sm mb-1">{t("instructorLabel", { name: teacher })}</p>
          <p className="text-xs text-muted mb-2">{t("instructorHint")}</p>
          <div className="flex items-center gap-1" role="group" aria-label={t("instructorLabel", { name: teacher })}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setTeacherStars(teacherStars === n ? 0 : n)}
                disabled={locked}
                aria-label={t("instructorStarAria", { n, name: teacher })}
                className={`h-12 w-12 text-2xl leading-none ${n <= teacherStars ? "text-accent" : "text-muted/40"}`}
              >
                ★
              </button>
            ))}
          </div>
          {/* Подсказка «нажмите ту же звезду ещё раз» у запертой формы была бы
              подписью-ложью: кнопки не нажимаются (правило AI, дефект живого прогона). */}
          {!locked ? (
            <p className="text-xs text-muted mt-1">
              {teacherStars > 0 ? t("instructorClear") : t("instructorOptional")}
            </p>
          ) : null}
        </div>
      ) : null}

      {photos.length > 0 ? (
        <div className="flex flex-wrap gap-2 mb-3">
          {photos.map((p) => (
            <span key={p.url} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt="" className="h-20 w-20 rounded-md object-cover" />
              {!locked ? (
                <button
                  type="button"
                  onClick={() => setPhotos(photos.filter((x) => x.url !== p.url))}
                  className="absolute -end-2 -top-2 h-7 w-7 rounded-full border border-hairline bg-card text-xs"
                  aria-label={t("removePhoto")}
                >
                  ✕
                </button>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}

      {!locked ? (
        <div className="space-y-2 mb-3">
          <MediaRightsConsent checked={rights} onChange={setRights} disabled={uploading} />
          <div className="flex flex-wrap gap-2">
            {rights ? (
              <label className={`${ADMIN_BUTTON} cursor-pointer`}>
                {uploading ? t("uploading") : t("addPhoto")}
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  className="hidden"
                  onChange={(e) => void addPhotos(e.target.files)}
                />
              </label>
            ) : (
              <span className={`${ADMIN_BUTTON} opacity-50`}>{t("addPhoto")}</span>
            )}
          </div>
        </div>
      ) : null}

      {locked ? <p className="text-sm text-muted mb-3">{t("lockedByReply")}</p> : null}

      <div className="flex flex-wrap gap-2">
        {!locked ? (
          <button type="button" onClick={submit} disabled={pending || stars === 0} className={ADMIN_BUTTON}>
            {existing ? t("saveEdit") : t("send")}
          </button>
        ) : null}
        {existing ? (
          <button type="button" onClick={remove} disabled={pending} className={`${ADMIN_BUTTON} border-hairline`}>
            {t("deleteMine")}
          </button>
        ) : null}
      </div>

      {stars === 0 && !locked ? <p className="text-xs text-muted mt-2">{t("starsRequired")}</p> : null}
      {error ? <p className="text-sm text-red-500 mt-2">{error}</p> : null}
      {saved ? <p className="text-sm text-accent mt-2">{t("saved")}</p> : null}
    </div>
  );
}
