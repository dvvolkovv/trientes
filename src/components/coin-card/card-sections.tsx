import type { PublicCoinCard } from "@/lib/coin-card-public";
import { declaredProviderView, declaredVolumeView } from "@/lib/coin-card-declared-volume";
import { previewDeclaredVolume } from "@/lib/coin-card-volume-preview";
import { auth } from "@/auth";
import { isStaffRole, type ViewerRole } from "@/lib/authz/policy";
import { ContractsSection } from "./sections/contracts-section";
import { TokenomicsSection } from "./sections/tokenomics-section";
import { MarketsSection } from "./sections/markets-section";
import { ChainTurnoverSection } from "./sections/chain-turnover-section";
import { TalerNetworkSection } from "./sections/taler-network-section";
import { AcceptanceSection } from "./sections/acceptance-section";
import { LegalSection } from "./sections/legal-section";
import { SecuritySection } from "./sections/security-section";
import { TeamSection } from "./sections/team-section";
import { MarketingSection } from "./sections/marketing-section";
import { CardLinksSection } from "./sections/links-section";
import { CardHistorySection } from "./history-section";
import { TranslatedBadge } from "./translated-badge";

/**
 * The project-supplied half of a coin page. Mounted both on top of an
 * existing Coin page and standalone, for cards that have no external feed
 * behind them at all.
 */
export async function CoinCardSections({
  card,
  translated = false,
  originalHref,
  fallbackPriceUsd = null,
}: {
  card: PublicCoinCard;
  translated?: boolean;
  originalHref?: string;
  /**
   * Цена со страницы монеты. Нужна посеянной карточке (слайс V): собственного
   * ценового индекса у неё нет — рынков ей никто не заявлял, — а комиссию
   * перевода без цены не перевести в доллары.
   */
  fallbackPriceUsd?: number | null;
}) {
  const badge = translated && originalHref
    ? <TranslatedBadge originalHref={originalHref} />
    : null;
  const priceUsd = card.priceIndex?.priceUsd ?? fallbackPriceUsd;
  const session = await auth();
  const role = (session?.user as { role?: string } | undefined)?.role;
  const storedVolume = declaredVolumeView(card.declaredVolume, card.declaredVolumeAt);
  const declaredVolume =
    role && isStaffRole(role as ViewerRole) ? previewDeclaredVolume(storedVolume) : storedVolume;
  const turnover = (
    <ChainTurnoverSection chainKey={card.nativeChain} symbol={card.symbol} priceUsd={priceUsd} />
  );
  return (
    <>
      <ContractsSection
        contracts={card.contracts}
        provenance={card.provenance}
        cardName={card.name}
        cardSymbol={card.symbol}
        nativeChain={card.nativeChain}
        chainFacts={card.chainFacts}
        priceUsd={priceUsd}
        networkSupply={
          card.supply?.checkError === "supply_share" ? card.supply.totalSupply : null
        }
      />
      <TokenomicsSection
        tokenomics={card.tokenomics}
        provenance={card.provenance}
        supply={card.supply}
        badge={badge}
      />
      <MarketsSection
        markets={card.markets}
        provenance={card.provenance}
        dexVolumes={card.dexVolumes}
        symbol={card.symbol}
        declaredVolume={declaredVolume}
        declaredProvider={declaredProviderView(card.declaredVolumeProvider)}
      />
      {/* Оборот в сети стоит рядом с объёмом обмена и подписан своими словами:
          это всё движение монеты между счетами, а не торги одной площадки.

          У Taler это же число ведёт служба статистики сети, и ведёт полнее: вся
          история, ноль пропусков, сверка со вторым источником и доля моста,
          которой у нас нет вовсе. Поэтому там показывается она, а наше чтение
          уходит в запасной путь — двух чисел об одном факте не бывает (правило
          CV). Молчит служба — возвращается наше, со своей подписью. */}
      {card.nativeChain === "taler" ? (
        <TalerNetworkSection symbol={card.symbol} fallback={turnover} />
      ) : (
        turnover
      )}
      <AcceptanceSection
        cardId={card.id}
        slug={card.slug}
        symbol={card.symbol}
        payments={card.payments}
        provenance={card.provenance}
        chainFacts={card.chainFacts}
        priceUsd={priceUsd}
      />
      <LegalSection legal={card.legal} />
      <SecuritySection security={card.security} />
      <TeamSection teamInfo={card.teamInfo} />
      <MarketingSection marketing={card.marketing} badge={badge} />
      <CardLinksSection links={card.links} />
      <CardHistorySection cardId={card.id} />
    </>
  );
}
