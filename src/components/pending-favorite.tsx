"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { addPendingFavorite } from "@/app/actions/watchlist";
import { FAV_PARAM, parseFav, stripFav } from "@/lib/favorites/pending";

/**
 * Исполняет отложенную закладку мягкой стены, когда человек вернулся уже
 * вошедшим: видит `?fav=` в адресе — кладёт закладку, убирает параметр и
 * перерисовывает страницу, чтобы звёздочка загорелась. Стоит в раскладке и
 * рисуется только вошедшему: у гостя закладку положить некуда.
 *
 * Пока человек проходит мастер карточки (IL), адрес возврата лежит в `next`, а
 * не в адресной строке, — поэтому закладка исполняется на той странице, куда
 * его вернули, а не в мастере.
 */
export function PendingFavorite() {
  const router = useRouter();
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return;
    const q = new URLSearchParams(window.location.search);
    const raw = q.get(FAV_PARAM);
    if (!raw) return;
    done.current = true;
    const clean = stripFav(window.location.pathname, window.location.search, window.location.hash);
    if (!parseFav(raw)) {
      window.history.replaceState(null, "", clean);
      return;
    }
    void addPendingFavorite(raw).then((r) => {
      window.history.replaceState(null, "", clean);
      if (r.ok) router.refresh();
    });
  }, [router]);

  return null;
}
