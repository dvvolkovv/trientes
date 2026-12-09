/**
 * Письма проекту (слайс CI). Чистые функции: текст письма — то, что стоит
 * читать тестом, а не вызывать через сеть.
 *
 * По-английски: получатель не наш пользователь, и языка его мы не знаем
 * (прецедент — служебные уведомления сотрудникам). Письма заявителю на языке
 * его кабинета бывают там, где кабинет есть; здесь его нет по построению.
 */

export type InviteLink = { name: string; url: string; kind?: "COIN_CARD" | "FINTECH" | "PRODUCT" };

/** Приветственное письмо: та самая «поздравительная открытка» с правами внутри. */
export function welcomeEmail(input: {
  domain: string;
  links: InviteLink[];
  forProjectsUrl: string;
}): { subject: string; text: string } {
  const site = input.forProjectsUrl.replace(/\/[a-zA-Z-]+\/for-projects\/?$/, "");
  // Среди объектов бывает паспорт товара (слайс FC), и у него другой порядок:
  // владельцем становится предприятие, а не человек. Сказать это надо в письме,
  // а не на странице приглашения: иначе человек идёт по ссылке и упирается.
  const hasProduct = input.links.some((l) => l.kind === "PRODUCT");
  // Карточка монеты бывает единственной целью, а бывает рядом с паспортом: тогда
  // в письме уместны оба абзаца.
  const hasCoinCard = input.links.some((l) => l.kind !== "PRODUCT");
  const lines = [
    `Welcome to Trientes — the crypto aggregator at ${site}.`,
    "",
    `We confirmed that your message came from ${input.domain}, so we are glad to hand the page over to your team.`,
    "",
    input.links.length === 1 ? "Your page:" : "Your pages:",
    ...input.links.map((l) => `  ${l.name}: ${l.url}`),
    "",
    "Each link works once and expires in 14 days. Follow it and sign in (or create an account) — the page becomes yours to edit.",
    ...(hasProduct
      ? [
          "",
          "A product passport is handed over to a company, not to a personal account: the company behind the brand facts is the one that passed our checks. Register your company on Trientes first (or sign in as a member of it), then follow the link.",
        ]
      : []),
    // Абзац про котировки и факты сети относится к карточке монеты. У паспорта
    // товара он неправда, поэтому печатается только при своей цели (найдено
    // живым прогоном FC: письмо о паспорте обещало читать цены с бирж).
    ...(hasCoinCard
      ? [
          "",
          "What we already read ourselves, with no input from you: prices and trading pairs from exchange tickers, and on-chain facts straight from your nodes — issuance, block time, finality, transfer fee.",
          `What you can add: description, logo, links, tokenomics, team, payment and legal details — see ${input.forProjectsUrl}.`,
        ]
      : []),
    ...(hasProduct
      ? [
          "",
          "On a product passport you set the facts of the thing itself: description and photos, warranty, documents and certification, country rules. Sellers attach their own prices to it and propose edits, which you accept or decline.",
          `More on how this works — ${input.forProjectsUrl}.`,
        ]
      : []),
    "",
    "If you publish the data you send to other aggregators over an API or a JSON feed, reply with the address: our engineers will connect it, so your page stays current without anyone typing it in.",
    "",
    "— Trientes",
  ];
  return { subject: `Welcome to Trientes — ${input.domain}`, text: lines.join("\n") };
}

/** Отказ: причина словами и приглашение написать снова. */
export function rejectionEmail(input: {
  domain: string;
  reason: string;
}): { subject: string; text: string } {
  return {
    subject: `Trientes — ${input.domain}`,
    text: [
      `We could not hand over the ${input.domain} pages on Trientes.`,
      "",
      input.reason,
      "",
      "You are welcome to write to us again with whatever is missing.",
      "",
      "— Trientes",
    ].join("\n"),
  };
}
