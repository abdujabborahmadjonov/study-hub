import "server-only";

import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema";

export type Db = BetterSQLite3Database<typeof schema>;

type Handle = { db: Db; sqlite: Database.Database };

// Reuse one connection across hot reloads in `next dev`.
const globalForDb = globalThis as unknown as { __canvasDb?: Handle };

function open(): Handle {
  // DATA_DIR lets a hosted deployment point at a persistent volume (e.g. /data).
  const dataDir = process.env.DATA_DIR?.trim() || path.join(process.cwd(), "data");
  fs.mkdirSync(dataDir, { recursive: true });

  const sqlite = new Database(path.join(dataDir, "canvas.db"));
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");

  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  return { db, sqlite };
}

function handle(): Handle {
  if (!globalForDb.__canvasDb) globalForDb.__canvasDb = open();
  return globalForDb.__canvasDb;
}

/** Typed Drizzle client. */
export function getDb(): Db {
  return handle().db;
}

/** Raw better-sqlite3 handle, for FTS5 queries Drizzle cannot express. */
export function getSqlite(): Database.Database {
  return handle().sqlite;
}

export { schema };
