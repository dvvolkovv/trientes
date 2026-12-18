import { prisma } from "./src/lib/prisma";
import { writeOffer } from "./src/lib/products/offer-write";
import fs from "node:fs";
const seed = JSON.parse(fs.readFileSync("/tmp/hc-seed.json", "utf8"));

async function main() {
  const owner = await prisma.user.findUniqueOrThrow({ where: { username: "hclive_owner" }, select: { id: true } });
  const actor = { kind: "user", userId: owner.id } as never;
  const base = {
    price: "9.50", currency: "EUR", unit: "pcs",
    cashbackPercent: "", referralPercent: "", taxPercent: "",
    priceMode: "FIXED", tiers: [], saleRules: null, onlineUrl: null,
    passVisits: "", passValidDays: "", passAppliesToProductId: null,
    livePlatform: null, livePlatformCustom: null, liveUrl: null, liveOpensMin: null,
    courseAccessDays: "", courseDeviceLimit: "",
    cancelCutoffHours: "", cancelPolicy: null, providerCancelTerms: null,
    warrantyMonths: "", warrantyTerms: "", returnDays: "", returnPolicy: "",
    sellCountries: ["PT"], sellChannels: ["OFFLINE"], stockVisibility: "BANDS", stockLowQty: "",
    shareSalesWithOwner: false, lotTracking: false,
  } as never;

  const below = await writeOffer({
    companyId: seed.company, productId: seed.product, actor,
    offer: { ...(base as object), returnDays: "7" } as never,
  });
  console.log("возврат 7 дней при минимуме 14:", JSON.stringify(below).slice(0, 120));

  const warranty = await writeOffer({
    companyId: seed.company, productId: seed.product, actor,
    offer: { ...(base as object), warrantyMonths: "6" } as never,
  });
  console.log("гарантия 6 мес при минимуме 24:", JSON.stringify(warranty).slice(0, 120));

  const ok = await writeOffer({
    companyId: seed.company, productId: seed.product, actor,
    offer: { ...(base as object), returnDays: "30", warrantyMonths: "36" } as never,
  });
  console.log("лучше закона (30 дн / 36 мес):", JSON.stringify(ok).slice(0, 120));
  const row = await prisma.productOffer.findFirst({
    where: { companyId: seed.company, productId: seed.product },
    select: { returnDays: true, warrantyMonths: true },
  });
  console.log("в базе предложение:", row);
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(String(e).slice(0, 400)); await prisma.$disconnect(); process.exit(1); });
