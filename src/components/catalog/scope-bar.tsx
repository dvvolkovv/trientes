"use client";

/**
 * «Где смотрим» — первая строка каталога (слайс FW).
 *
 * Страна лежит в том же cookie, что завёл слайс EI (`trn_country`, год), и выбор руками
 * старше нашей догадки по адресу. Cookie из серверного компонента Next не выставить —
 * поэтому пишет её браузер (приём возрастной заслонки EH).
 *
 * «Рядом со мной» спрашивает геолокацию **в момент нажатия** и отдаёт код страны
 * обратному геокодеру (тот же путь, что у места материала в CD): координат человека мы не
 * храним нигде (решение BG). Отказ в разрешении — честная строка, а не тишина.
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { SCOPE_WORLD } from "@/lib/catalog/scope";
import { LineIcon } from "@/components/icons/line-icon";

const YEAR = 60 * 60 * 24 * 365;

export type ScopeBarProps = {
  mode: "world" | "country";
  country: string | null;
  countryLabel: string | null;
  city: string | null;
  guessed: boolean;
  countries: { code: string; label: string }[];
  cities: string[];
  labels: {
    here: string; world: string; near: string; guess: string; pickCountry: string;
    city: string; wholeCountry: string; note: string; locating: string; denied: string; change: string;
  };
};

export function ScopeBar(props: ScopeBarProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function remember(value: string) {
    document.cookie = `trn_country=${value}; path=/; max-age=${YEAR}; SameSite=Lax`;
  }
  function go(params: Record<string, string | null>) {
    const u = new URL(window.location.href);
    for (const [k, v] of Object.entries(params)) {
      if (v === null) u.searchParams.delete(k);
      else u.searchParams.set(k, v);
    }
    // Страница страны меняется целиком — номер страницы сбрасываем.
    u.searchParams.delete("page");
    setOpen(false);
    startTransition(() => router.push(`${u.pathname}${u.search}`));
  }

  function pickWorld() {
    remember(SCOPE_WORLD);
    go({ scope: "world", country: null, city: null });
  }
  function pickCountry(code: string) {
    remember(code);
    go({ scope: null, country: code, city: null });
  }
  function pickCity(city: string | null) {
    go({ city: city || null });
  }
  function near() {
    if (!("geolocation" in navigator)) return;
    setBusy("locating");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await fetch(
            `/api/geo/country?lat=${pos.coords.latitude.toFixed(4)}&lon=${pos.coords.longitude.toFixed(4)}`,
          );
          const data = (await res.json()) as { country?: string | null };
          if (data?.country) {
            remember(data.country);
            go({ scope: null, country: data.country, city: null });
            return;
          }
        } catch {
          /* молчание службы — это «не знаем», а не поломка страницы */
        }
        setBusy("denied");
      },
      () => setBusy("denied"),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 600_000 },
    );
  }

  const title = props.mode === "world" ? props.labels.world : `${props.countryLabel ?? props.country}${props.city ? ` · ${props.city}` : ""}`;

  return (
    <div className="mb-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full min-h-12 items-center gap-2 rounded-xl border border-hairline bg-card px-3.5 py-2 text-start"
        aria-expanded={open}
      >
        <LineIcon name="pin" />
        {/* Подпись догадки видна и на телефоне: иначе человек не поймёт, почему ему
            показывают Германию, а молча выдать догадку за факт нельзя (правило BD). */}
        <span className="min-w-0 flex-1">
          <b className="block truncate text-[15px]">{title}</b>
          {props.guessed && props.mode === "country" ? (
            <span className="block truncate text-[11.5px] font-normal text-muted">{props.labels.guess}</span>
          ) : null}
        </span>
        <span className="text-muted">{open ? "▴" : "▾"}</span>
      </button>

      {open ? (
        <div className="mt-2 rounded-xl border border-hairline bg-card p-3.5">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={pickWorld}
              className={`min-h-11 rounded-lg border px-3 text-sm ${props.mode === "world" ? "border-accent bg-accent text-accent-foreground font-medium" : "border-hairline"}`}
            >
              <LineIcon name="globe" className="me-1 inline h-[13px] w-[13px] align-[-2px]" />{props.labels.world}
            </button>
            <button type="button" onClick={near} className="min-h-11 rounded-lg border border-hairline px-3 text-sm">
              <LineIcon name="pin" className="me-1 inline h-[13px] w-[13px] align-[-2px]" />{props.labels.near}
            </button>
          </div>
          {busy ? (
            <p className="mt-2 text-[12px] text-muted">{busy === "locating" ? props.labels.locating : props.labels.denied}</p>
          ) : null}

          <div className="mt-3 text-[11.5px] text-muted">{props.labels.pickCountry}</div>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {props.countries.map((c) => (
              <button
                key={c.code}
                type="button"
                onClick={() => pickCountry(c.code)}
                className={`min-h-9 rounded-full border px-3 text-[13px] ${
                  props.mode === "country" && props.country === c.code
                    ? "border-accent bg-accent text-accent-foreground font-medium"
                    : "border-hairline bg-card-alt"
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>

          {props.mode === "country" && props.cities.length ? (
            <>
              <div className="mt-3 text-[11.5px] text-muted">{props.labels.city}</div>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => pickCity(null)}
                  className={`min-h-9 rounded-full border px-3 text-[13px] ${!props.city ? "border-accent bg-accent text-accent-foreground font-medium" : "border-hairline bg-card-alt"}`}
                >
                  {props.labels.wholeCountry}
                </button>
                {props.cities.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => pickCity(c)}
                    className={`min-h-9 rounded-full border px-3 text-[13px] ${props.city === c ? "border-accent bg-accent text-accent-foreground font-medium" : "border-hairline bg-card-alt"}`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </>
          ) : null}

          <p className="mt-3 text-[11.5px] text-muted">{props.labels.note}</p>
        </div>
      ) : null}
    </div>
  );
}
