import { config } from "dotenv";
config();
import { redis } from "@/lib/redis";
import { QUOTA_SERVICES } from "@/lib/quota/budget";
import { planRun } from "@/lib/quota/plan";

async function main() {
  if (redis.status === "wait" || redis.status === "end") await redis.connect();
  const plan = await planRun(redis as never, QUOTA_SERVICES.coingecko, {
    runsPerDay: 24,
    fixedCostPerRun: 0,
    perRunCap: 20,
  });
  console.log("бюджет прогона подробностей:", JSON.stringify(plan));
  await redis.quit();
}
void main();
