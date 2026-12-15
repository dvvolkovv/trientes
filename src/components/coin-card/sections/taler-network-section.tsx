import type { ReactNode } from "react";
import { readTalerNetwork } from "@/lib/taler-network-read";
import { TalerNetworkBlock } from "../taler-network-block";

/**
 * Блок «Переводы в сети Taler» с серверным чтением службы (этап 3, раздел 4).
 *
 * Сервер читает сводку и дневной ряд, считает итоги и отдаёт их блоку начальным
 * состоянием: строка за сутки и итоги видны в разметке страницы, а не появляются
 * после загрузки браузером. График по-прежнему рисует клиент.
 *
 * Блок монтируется **всегда**, даже когда служба молчит: тогда он показывает
 * запасное чтение цепи (слайс FR) и продолжает спрашивать службу — она бывает
 * замолкает и возвращается посреди сеанса, и перезагружать ради этого страницу
 * человек не обязан.
 */
export async function TalerNetworkSection({
  symbol,
  fallback,
}: {
  symbol: string;
  fallback: ReactNode;
}) {
  const data = await readTalerNetwork();
  return (
    <TalerNetworkBlock
      symbol={symbol}
      fallback={fallback}
      initialSummary={data?.summaryRaw ?? null}
      initialTotals={data?.totals ?? null}
    />
  );
}
