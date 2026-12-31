import { PrismaClient } from "@prisma/client";
import { assertOwnDatabase } from "./env.js";

export function makeDb(url?: string): PrismaClient {
  const u = assertOwnDatabase(url ?? process.env.DATABASE_URL);
  return new PrismaClient({ datasources: { db: { url: u } } });
}
