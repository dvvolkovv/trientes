"use client";

import { useCallback, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { SoftWallSheet } from "@/components/soft-wall";
import { toggleExchangeWatchlist } from "@/app/actions/watchlist";

export function ExchangeStar({
  exchangeId,
  initialWatched,
  isAuthed,
  locale,
}: {
  exchangeId: string;
  initialWatched: boolean;
  isAuthed: boolean;
  locale: string;
}) {
  const [watched, setWatched] = useState(initialWatched);
  const [pending, start] = useTransition();
  const [wall, setWall] = useState(false);
  const closeWall = useCallback(() => setWall(false), []);
  const t = useTranslations("exchanges");

  return (
    <>
    <button
      type="button"
      aria-label={watched ? t("unfavorite") : t("favorite")}
      title={watched ? t("unfavorite") : t("favorite")}
      disabled={pending}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        if (!isAuthed) {
          // Мягкая стена: объясняем, зачем аккаунт, и после входа возвращаем
          // сюда с уже отмеченным (`src/lib/favorites/pending.ts`).
          setWall(true);
          return;
        }
        const next = !watched;
        setWatched(next);
        start(async () => {
          const res = await toggleExchangeWatchlist(exchangeId);
          if (!res.ok) setWatched(!next);
          else if (res.watched !== undefined) setWatched(res.watched);
        });
      }}
      className={`inline-flex items-center justify-center transition-colors ${
        watched ? "text-accent" : "text-muted hover:text-foreground"
      } ${pending ? "opacity-50" : ""}`}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill={watched ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-4 w-4"
        aria-hidden="true"
      >
        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
      </svg>
    </button>
    <SoftWallSheet open={wall} onClose={closeWall} locale={locale} fav={{ kind: "exchange", id: exchangeId }} />
    </>
  );
}
