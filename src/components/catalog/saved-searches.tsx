"use client";

/**
 * «Запомнить этот поиск» (слайс FW). Живёт в браузере, а не в базе: это поездка, а не
 * коллекция, и таблица отдала бы её только вошедшим (тот же разбор, что у отметок по
 * пути в BK). Пять наборов — сторож, а не норма.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

const KEY = "trn_catalog_searches_v1";
const MAX = 5;

type Saved = { name: string; search: string };

function read(): Saved[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((x): x is Saved => Boolean(x) && typeof (x as Saved).name === "string" && typeof (x as Saved).search === "string")
      .slice(0, MAX);
  } catch {
    return [];
  }
}

export function SavedSearches({ name, canSave, labels }: {
  name: string;
  canSave: boolean;
  labels: { remember: string; remove: string };
}) {
  const router = useRouter();
  const [list, setList] = useState<Saved[]>([]);
  useEffect(() => setList(read()), []);

  function save() {
    const search = window.location.search || "?";
    const next = [{ name, search }, ...read().filter((s) => s.search !== search)].slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(next));
    setList(next);
  }
  function drop(search: string) {
    const next = read().filter((s) => s.search !== search);
    localStorage.setItem(KEY, JSON.stringify(next));
    setList(next);
  }

  if (!list.length && !canSave) return null;
  return (
    <div className="mb-3 flex flex-wrap gap-2">
      {list.map((s) => (
        <span key={s.search} className="inline-flex items-center overflow-hidden rounded-full border border-hairline bg-card-alt">
          <button
            type="button"
            onClick={() => router.push(`${window.location.pathname}${s.search}`)}
            className="min-h-9 ps-3 pe-2 text-[13px]"
          >
            ★ {s.name}
          </button>
          <button type="button" onClick={() => drop(s.search)} aria-label={labels.remove} className="min-h-9 pe-2.5 ps-1 text-muted">
            ✕
          </button>
        </span>
      ))}
      {canSave ? (
        <button type="button" onClick={save} className="min-h-9 rounded-full border border-hairline bg-card-alt px-3 text-[13px]">
          + {labels.remember}
        </button>
      ) : null}
    </div>
  );
}
