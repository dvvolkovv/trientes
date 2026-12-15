"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createChart, HistogramSeries, type IChartApi, type ISeriesApi, type Time } from "lightweight-charts";
import { useLocale, useTranslations } from "next-intl";
import {
  TALER_NETWORK_API,
  TALER_NETWORK_POLL_MS,
  TALER_INTERVALS,
  formatPlanck,
  isSummaryStale,
  parseTalerSeries,
  parseTalerSummary,
  parseTotals,
  planckToNumber,
  takeSeriesWindow,
  talerTotals,
  type SerializedTotals,
  type TalerInterval,
  type TalerNetworkSummary,
  type TalerRow,
  type TalerSeriesTotals,
  type TalerTotals,
} from "@/lib/taler-network";
import { intlLocale } from "@/lib/locales";

const TOTAL = "rgba(120,160,255,0.45)";
const OURS = "#F08A24";
const GRID = "#2A2932";
const TEXT = "#9C99A6";

/**
 * Переводы в сети Taler: строка за сутки и гистограмма по дням или часам.
 *
 * Строка и график — **одно место и один опрос**: задание ставит их в двух местах
 * карточки (строку под рынком обмена, график под свечами), но это потребовало бы
 * двух опросов службы, а правило дополнения «на каждом опросе: не 200 — ни
 * строки, ни графика» выполняется чище одним блоком. Свечи — про пару обмена, а
 * это про сеть, и рядом с рынком ему место не хуже.
 *
 * `fallback` — наше собственное чтение цепи (слайс FR), нарисованное сервером и
 * переданное сюда ребёнком: служба молчит — показываем его, со своей подписью.
 * Двух чисел об одном факте разом не бывает (правило CV).
 */
export function TalerNetworkBlock({
  symbol,
  fallback,
  initialSummary = null,
  initialTotals = null,
}: {
  symbol: string;
  fallback: ReactNode;
  /**
   * Сводка и итоги, прочитанные сервером (этап 3, раздел 4). Сводка приходит
   * **сырой** и поднимается тем же разбором, что на сервере: второй разбор
   * разошёлся бы с первым (урок BX). Итоги уже посчитаны — ряд в разметку не
   * кладём, его клиент спросит сам.
   */
  initialSummary?: unknown;
  initialTotals?: SerializedTotals | null;
}) {
  const t = useTranslations("coinCard.talerNetwork");
  const locale = useLocale();
  const [summary, setSummary] = useState<TalerNetworkSummary | null>(() =>
    parseTalerSummary(initialSummary),
  );
  const [interval, setIntervalKey] = useState<TalerInterval>("1d");
  const [rows, setRows] = useState<TalerRow[] | null>(null);
  /**
   * Итоги считаются **только по дневному ряду**, и поэтому живут своим
   * состоянием, а не выводятся из `rows`: переключатель «по часам» меняет `rows`
   * на часовой ряд, и сумма по нему под подписью «за всё время» была бы
   * девяноста сутками, выданными за всю историю. Начальное значение — то, что
   * посчитал сервер; дальше его обновляет только чтение `1d.json`.
   */
  const [totals, setTotals] = useState<TalerSeriesTotals | null>(() => parseTotals(initialTotals));
  const [now, setNow] = useState<number | null>(null);
  const [hover, setHover] = useState<TalerRow | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const totalRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const oursRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const rowsRef = useRef<TalerRow[]>([]);
  /**
   * Какому шагу уже подогнан масштаб. `fitContent` стоял на каждой записи
   * данных, а они обновляются опросом раз в две минуты: человеку, увеличившему
   * кусок истории, масштаб сбрасывало бы дважды в минуту. Подгоняем один раз —
   * при создании графика и смене шага, — дальше масштаб его (задание, раздел 3).
   */
  const fittedRef = useRef<TalerInterval | null>(null);

  // Сводка: по кругу. Любой ответ, кроме 200 с верной формой, гасит блок —
  // каждым опросом, а не только первым.
  useEffect(() => {
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      try {
        const res = await fetch(`${TALER_NETWORK_API}/summary.json`, {
          signal: ac.signal,
          cache: "no-store",
        });
        const parsed = res.ok ? parseTalerSummary(await res.json()) : null;
        if (!ac.signal.aborted) {
          setSummary(parsed);
          setNow(Date.now());
        }
      } catch {
        if (!ac.signal.aborted) setSummary(null);
      }
      if (!ac.signal.aborted) timer = setTimeout(load, TALER_NETWORK_POLL_MS);
    };
    void load();
    return () => {
      ac.abort();
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Ряд: при смене шага и в том же круге. Нет сводки — ряд не спрашиваем:
  // блока всё равно не будет.
  useEffect(() => {
    if (!summary) return;
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      try {
        const res = await fetch(`${TALER_NETWORK_API}/${interval}.json`, {
          signal: ac.signal,
          cache: "no-store",
        });
        const parsed = res.ok ? parseTalerSeries(await res.json(), interval) : null;
        if (!ac.signal.aborted) {
          setRows(parsed);
          // Ряд не ответил — итогов нет: правило «не 200 — ни строки, ни
          // графика» относится и к ним (раздел 5).
          if (interval === "1d") setTotals(parsed ? talerTotals(parsed) : null);
        }
      } catch {
        if (!ac.signal.aborted) {
          setRows(null);
          if (interval === "1d") setTotals(null);
        }
      }
      if (!ac.signal.aborted) timer = setTimeout(load, TALER_NETWORK_POLL_MS);
    };
    void load();
    return () => {
      ac.abort();
      if (timer) clearTimeout(timer);
    };
  }, [summary, interval]);

  const shown = useMemo(() => (rows ? takeSeriesWindow(rows, interval) : null), [rows, interval]);
  const decimals = summary?.decimals ?? 12;


  // График создаётся один раз и живёт, пока блок на экране.
  useEffect(() => {
    if (!summary || !shown || shown.length === 0 || !containerRef.current) return;
    if (chartRef.current) return;
    const chart = createChart(containerRef.current, {
      width: containerRef.current.clientWidth,
      height: 240,
      layout: { background: { color: "transparent" }, textColor: TEXT },
      grid: { vertLines: { color: GRID }, horzLines: { color: GRID } },
      rightPriceScale: { borderVisible: false },
      timeScale: {
        borderVisible: false,
        timeVisible: interval === "1h",
        /**
         * Умолчание — полпикселя на столбец, и тысяча дневных столбцов в него не
         * сжимается: живой прогон 15.12 показал, что `fitContent` упирается в
         * него и на экране 390 px показывает не всю историю, а её хвост, а на
         * широком оставляет слева пустоту в полэкрана. «Вся история целиком»
         * (задание, раздел 3) требует позволить столбцу стать тоньше.
         */
        minBarSpacing: 0.05,
      },
      handleScale: { axisPressedMouseMove: false },
    });
    chartRef.current = chart;
    // Весь объём периода, а поверх — доля моста: она часть целого, а не
    // слагаемое, поэтому ряды накладываются от одного начала отсчёта.
    totalRef.current = chart.addSeries(HistogramSeries, { color: TOTAL, priceFormat: { type: "volume" } });
    oursRef.current = chart.addSeries(HistogramSeries, { color: OURS, priceFormat: { type: "volume" } });
    chart.subscribeCrosshairMove((param) => {
      const time = param.time as number | undefined;
      setHover(time == null ? null : (rowsRef.current.find((r) => r.t === time) ?? null));
    });
    const onResize = () => {
      if (containerRef.current) chart.applyOptions({ width: containerRef.current.clientWidth });
    };
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      chart.remove();
      chartRef.current = null;
      totalRef.current = null;
      oursRef.current = null;
      fittedRef.current = null;
    };
  }, [summary, shown, interval]);

  // Шаг сменился — ось времени показывает часы только у часового ряда.
  useEffect(() => {
    chartRef.current?.timeScale().applyOptions({ timeVisible: interval === "1h" });
  }, [interval]);

  // Данные в график.
  useEffect(() => {
    if (!shown || !totalRef.current || !oursRef.current) return;
    rowsRef.current = shown;
    totalRef.current.setData(
      shown.map((r) => ({ time: r.t as Time, value: planckToNumber(r.amount, decimals) })),
    );
    oursRef.current.setData(
      shown.map((r) => ({ time: r.t as Time, value: planckToNumber(r.oursAmount, decimals) })),
    );
    if (fittedRef.current !== interval) {
      chartRef.current?.timeScale().fitContent();
      fittedRef.current = interval;
    }
  }, [shown, decimals, interval]);

  // Служба не ответила или ответила не тем — показываем своё чтение.
  if (!summary) return <>{fallback}</>;

  const amount = (v: bigint) => formatPlanck(v, decimals, locale);
  const stale = now != null && isSummaryStale(summary.updatedAt, now);
  const at = new Date(summary.updatedAt).toISOString().slice(11, 16);
  /**
   * Дата — словом месяца, а не `07.03.2024`: ту же карточку читают на тринадцати
   * языках, и короткая запись даёт «07.03.2024» по-русски против «3/7/24»
   * по-английски — один день, прочитанный как два разных.
   */
  const day = (ms: number) =>
    new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeZone: "UTC" }).format(
      new Date(ms),
    );
  /** Итоги покрыты с момента, с которого служба знает цепь; график — с первых полных суток. */
  const from = day(summary.coverage.fromTime);
  const ticker = symbol.toUpperCase();
  const totalArgs = (x: TalerTotals) => ({
    amount: amount(x.amount),
    symbol: ticker,
    count: x.transfers,
    ours: amount(x.oursAmount),
    oursCount: x.oursTransfers,
  });

  return (
    <section id="taler-network" className="mt-8 border border-hairline rounded-[16px] bg-card p-4 md:p-5">
      <h2 className="text-[13px] uppercase tracking-[0.12em] text-muted">{t("title")}</h2>

      {summary.last24h ? (
        <p className="text-sm mt-2">
          <span className="num">
            {t("line", {
              amount: amount(summary.last24h.amount),
              symbol: ticker,
              count: summary.last24h.transfers,
              ours: amount(summary.last24h.ours.amount),
              oursCount: summary.last24h.ours.transfers,
            })}
          </span>
          {stale && <span className="num text-muted"> · {t("asOf", { at })} UTC</span>}
        </p>
      ) : (
        <p className="text-sm mt-2 text-muted">{t("noDay")}</p>
      )}

      {/* Итоги: вся история и тридцать последних полных суток. Сложены из тех же
          строк, что нарисованы ниже столбцами, — число строки и сумма графика
          обязаны сходиться (правило CV). */}
      {totals && (
        <>
          <p className="text-sm mt-1">
            <span className="num">
              {t(summary.coverage.complete ? "total" : "totalPartial", {
                date: from,
                ...totalArgs(totals.all),
              })}
            </span>
          </p>
          {totals.last30 && (
            <p className="text-sm mt-1">
              <span className="num">{t("last30", totalArgs(totals.last30))}</span>
            </p>
          )}
          {!summary.coverage.complete && (
            <p className="num text-[11px] text-muted mt-1">{t("backfill", { date: from })}</p>
          )}
        </>
      )}

      {/* Почему объём сети больше суммы переносов — словами, иначе числа строки и
          подсказки «вкл. переносы» читались бы как спор. */}
      <p className="text-[11px] text-muted mt-2">{t("note")}</p>
      {/* И почему один день бывает выше года: это не рынок, а чьи-то переводы
          между своими счетами (задание, раздел 2 — всегда, без условий). */}
      <p className="text-[11px] text-muted mt-1">{t("bigDays")}</p>

      {shown && shown.length > 0 && (
        <div className="mt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
            <h3 className="num text-[12px] uppercase tracking-[0.15em] text-muted">
              {t("chartTitle", { symbol: ticker })}
            </h3>
            <div className="flex flex-wrap gap-1">
              {TALER_INTERVALS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setIntervalKey(key)}
                  className={
                    "text-[11px] uppercase tracking-wider px-2 py-1 rounded-md transition-colors " +
                    (key === interval
                      ? "bg-foreground text-bg"
                      : "text-muted border border-hairline hover:text-foreground")
                  }
                >
                  {t(key === "1d" ? "byDay" : "byHour")}
                </button>
              ))}
            </div>
          </div>
          <p className="text-[11px] text-muted mb-2">
            <span className="inline-block w-2 h-2 rounded-sm align-middle" style={{ background: TOTAL }} />{" "}
            {t("legendTotal")} ·{" "}
            <span className="inline-block w-2 h-2 rounded-sm align-middle" style={{ background: OURS }} />{" "}
            {t("legendOurs")}
          </p>
          <div ref={containerRef} className="w-full" />
          <p className="num text-[11px] text-muted mt-2 min-h-4">
            {hover
              ? t("hover", {
                  amount: amount(hover.amount),
                  symbol: ticker,
                  count: hover.transfers,
                  ours: amount(hover.oursAmount),
                  oursCount: hover.oursTransfers,
                })
              : interval === "1d"
                ? t("windowDays", { date: day(shown[0].t * 1000) })
                : t("windowHours")}
          </p>
        </div>
      )}
    </section>
  );
}
