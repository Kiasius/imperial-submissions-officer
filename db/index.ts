import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

export function getDb() {
  if (!env.DB) {
    throw new Error(
      "Database binding `DB` is unavailable. Configure the local SQLite shim or Cloudflare D1 binding `DB` before accessing the database."
    );
  }

  return drizzle(env.DB, { schema });
}
