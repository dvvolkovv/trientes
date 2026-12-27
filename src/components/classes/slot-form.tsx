"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { createClassSlots } from "@/app/actions/classes";
import { ADMIN_BUTTON, ADMIN_TILE_CHOICE } from "@/lib/admin-ui";
import { MAX_SERIES_WEEKS, WEEKDAY_KEYS } from "@/lib/classes/rules";

export type ClassOfferOption = {
  productId: string;
  name: string;
  /** Пояс зала подставляется сам (BN); у онлайн-занятия его выбирает продавец. */
  places: { pointId: string; name: string; timezone: string | null }[];
  /**
   * Мест в группе из паспорта (слайс FV): «Максимум участников — 15» было текстом
   * характеристики и с ёмкостью занятия никак не связано — у числа оказалось два
   * автора. Теперь паспорт **подставляет** его новому занятию, а правит продавец,
   * когда зал другой (правило BI).
   */
  defaultCapacity?: number | null;
};

/**
 * Форма постановки занятий: одно или серия по дням недели.
 *
 * Серия — не повторяющееся правило, а материализованные слоты: бесконечное «каждый
 * вторник» пришлось бы разворачивать при каждом показе страницы и чинить при каждой
 * отмене одного занятия (разбор спеки, раздел 10).
 */
export function SlotForm({
  companyId,
  offers,
  members,
  timezones,
  defaultTimezone,
}: {
  companyId: string;
  offers: ClassOfferOption[];
  members: { userId: string; label: string }[];
  timezones: string[];
  defaultTimezone: string;
}) {
  const t = useTranslations("cabinetClasses");
  const router = useRouter();
  const [productId, setProductId] = useState(offers[0]?.productId ?? "");
  const [room, setRoom] = useState("");
  const [placeId, setPlaceId] = useState(offers[0]?.places[0]?.pointId ?? "online");
  const [startDay, setStartDay] = useState(new Date().toISOString().slice(0, 10));
  const [time, setTime] = useState("19:00");
  const [duration, setDuration] = useState("60");
  const [capacity, setCapacity] = useState(String(offers[0]?.defaultCapacity ?? 12));
  /** Ёмкость, которую человек поправил руками: подстановка из паспорта её не затирает. */
  const [capacityTouched, setCapacityTouched] = useState(false);
  /** Безлимит — свойство онлайн-занятия (слайс DZ): в зал бесконечно людей не впустишь. */
  const [unlimited, setUnlimited] = useState(false);
  const [liveUrl, setLiveUrl] = useState("");
  const [weekdays, setWeekdays] = useState<string[]>([]);
  const [weeks, setWeeks] = useState("4");
  const [timezone, setTimezone] = useState(defaultTimezone);
  const [instructor, setInstructor] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<number | null>(null);
  const [pending, start] = useTransition();

  const offer = offers.find((o) => o.productId === productId) ?? offers[0];
  useEffect(() => {
    // Сменили занятие — подставляем его мест в группе; набранное руками не трогаем.
    if (capacityTouched) return;
    const fromPassport = offer?.defaultCapacity;
    if (fromPassport) setCapacity(String(fromPassport));
  }, [offer?.productId, offer?.defaultCapacity, capacityTouched]);
  const field = "w-full bg-card border border-hairline rounded-md px-3 py-2 text-sm";
  const label = "text-[12px] uppercase tracking-[0.14em] text-muted";
  const online = placeId === "online";

  if (offers.length === 0) {
    return <p className="rounded-md border border-hairline p-3 text-sm text-muted">{t("noClassOffers")}</p>;
  }

  return (
    <div className="space-y-4">
      <label className="block space-y-1">
        <span className={label}>{t("form.product")}</span>
        <select
          className={field}
          value={productId}
          onChange={(e) => {
            setProductId(e.target.value);
            const next = offers.find((o) => o.productId === e.target.value);
            setPlaceId(next?.places[0]?.pointId ?? "online");
          }}
        >
          {offers.map((o) => (
            <option key={o.productId} value={o.productId}>
              {o.name}
            </option>
          ))}
        </select>
      </label>

      <label className="block space-y-1">
        <span className={label}>{t("form.place")}</span>
        <select
          className={field}
          value={placeId}
          onChange={(e) => {
            setPlaceId(e.target.value);
            const place = offer?.places.find((p) => p.pointId === e.target.value);
            if (place?.timezone) setTimezone(place.timezone);
          }}
        >
          {(offer?.places ?? []).map((p) => (
            <option key={p.pointId} value={p.pointId}>
              {p.name}
              {p.timezone ? ` · ${p.timezone}` : ""}
            </option>
          ))}
          <option value="online">{t("form.online")}</option>
        </select>
      </label>

      {online ? null : (
        <label className="block space-y-1">
          <span className={label}>{t("form.room")}</span>
          <input className={field} value={room} maxLength={40} onChange={(e) => setRoom(e.target.value)} placeholder={t("form.roomPlaceholder")} />
          <span className="block text-[12px] text-muted">{t("form.roomHint")}</span>
        </label>
      )}

      {/* Пояс спрашивается у онлайн-занятия и у зала без пояса: без него «19:00» —
          неизвестно чей вечер (правило BN). */}
      {online || !offer?.places.find((p) => p.pointId === placeId)?.timezone ? (
        <label className="block space-y-1">
          <span className={label}>{t("form.timezone")}</span>
          <select className={field} value={timezone} onChange={(e) => setTimezone(e.target.value)}>
            {timezones.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="text-[12px] text-muted">
          {t("form.timezoneFromPoint", { tz: offer?.places.find((p) => p.pointId === placeId)?.timezone ?? "" })}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1">
          <span className={label}>{t("form.startDay")}</span>
          <input type="date" className={field} value={startDay} onChange={(e) => setStartDay(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className={label}>{t("form.time")}</span>
          <input type="time" className={field} value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <label className="block space-y-1">
          <span className={label}>{t("form.duration")}</span>
          <input
            type="number"
            inputMode="numeric"
            className={field}
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
          />
        </label>
        <label className="block space-y-1">
          <span className={label}>{t("form.capacity")}</span>
          <input
            type="number"
            inputMode="numeric"
            className={field}
            value={unlimited ? "" : capacity}
            disabled={unlimited}
            placeholder={unlimited ? t("form.capacityAny") : undefined}
            onChange={(e) => {
              setCapacityTouched(true);
              setCapacity(e.target.value);
            }}
          />
        </label>
      </div>

      {/* Мест без ограничения — только у онлайна (слайс DZ, ТЗ «мест на слот
          (опционально)»). У очного занятия зал конечен, и такая галочка была бы
          обещанием, которого не сдержать, — поэтому её там нет вовсе (правило BI). */}
      {online ? (
        <label className="flex items-start gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={unlimited}
            onChange={(e) => setUnlimited(e.target.checked)}
            className="mt-1 h-4 w-4"
          />
          <span>{t("form.unlimited")}</span>
        </label>
      ) : null}

      {/* Ссылка этого занятия сильнее постоянной комнаты предложения: своя ссылка у
          каждого эфира — обычное дело. Раскрывается записавшемуся за N минут до начала. */}
      {online ? (
        <label className="block space-y-1">
          <span className={label}>{t("form.liveUrl")}</span>
          <input className={field} value={liveUrl} onChange={(e) => setLiveUrl(e.target.value)} placeholder="https://" />
          <span className="block text-[12px] text-muted">{t("form.liveUrlHint")}</span>
        </label>
      ) : null}

      <div className="space-y-2">
        <span className={label}>{t("form.repeat")}</span>
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
          {WEEKDAY_KEYS.map((day) => {
            const on = weekdays.includes(day);
            return (
              <button
                key={day}
                type="button"
                className={`${ADMIN_TILE_CHOICE} min-h-12 items-center justify-center text-center ${on ? "border-accent" : ""}`}
                onClick={() => setWeekdays(on ? weekdays.filter((d) => d !== day) : [...weekdays, day])}
              >
                <span className="text-[13px] font-semibold">{t(`weekday.${day}`)}</span>
              </button>
            );
          })}
        </div>
        {weekdays.length > 0 ? (
          <label className="block space-y-1">
            <span className={label}>{t("form.weeks", { max: MAX_SERIES_WEEKS })}</span>
            <input
              type="number"
              inputMode="numeric"
              className={field}
              value={weeks}
              onChange={(e) => setWeeks(e.target.value)}
            />
          </label>
        ) : (
          <p className="text-[12px] text-muted">{t("form.singleHint")}</p>
        )}
      </div>

      <label className="block space-y-1">
        <span className={label}>{t("form.instructor")}</span>
        <select className={field} value={instructor} onChange={(e) => setInstructor(e.target.value)}>
          <option value="">{t("form.noInstructor")}</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.label}
            </option>
          ))}
        </select>
        <span className="block text-[12px] text-muted">{t("form.instructorHint")}</span>
      </label>

      <label className="block space-y-1">
        <span className={label}>{t("form.note")}</span>
        <textarea className={field} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>

      <button
        type="button"
        className={ADMIN_BUTTON}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            setCreated(null);
            const r = await createClassSlots({
              companyId,
              productId,
              startDay,
              time,
              durationMin: Number(duration),
              capacity: online && unlimited ? null : Number(capacity),
              weekdays,
              weeks: Number(weeks),
              pointId: online ? null : placeId,
              room: online ? null : room.trim() || null,
              online,
              timezone,
              instructorUserId: instructor || null,
              liveUrl: online ? liveUrl.trim() || null : null,
              note: note.trim() || null,
            });
            if (r.ok) {
              setCreated(r.created);
              router.refresh();
            } else {
              setError(r.reason);
            }
          })
        }
      >
        {pending ? t("form.saving") : t("form.submit")}
      </button>
      {created !== null ? <p className="text-[13px] text-accent">{t("form.created", { count: created })}</p> : null}
      {error ? <p className="text-[13px] text-down">{t(`form.error.${error}`)}</p> : null}
    </div>
  );
}
