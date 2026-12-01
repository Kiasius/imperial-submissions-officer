import Database from "better-sqlite3";
import { chmodSync, existsSync } from "node:fs";

type BoundValue = string | number | bigint | null | Uint8Array | boolean | Date | undefined;

function sqliteValue(value: BoundValue): string | number | bigint | null | Uint8Array {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Date) return Math.floor(value.getTime() / 1000);
  return value;
}

export class LocalD1PreparedStatement {
  constructor(
    private readonly database: Database.Database,
    readonly sql: string,
    private readonly values: BoundValue[] = [],
  ) {}

  bind(...values: BoundValue[]): LocalD1PreparedStatement {
    return new LocalD1PreparedStatement(this.database, this.sql, values);
  }

  executeRun() {
    const started = performance.now();
    const info = this.database.prepare(this.sql).run(...this.values.map(sqliteValue));
    return {
      success: true,
      meta: {
        changes: info.changes,
        last_row_id: Number(info.lastInsertRowid),
        duration: performance.now() - started,
      },
      results: [],
    };
  }

  async run() {
    return this.executeRun();
  }

  async all<T = Record<string, unknown>>() {
    const results = this.database.prepare(this.sql).all(...this.values.map(sqliteValue)) as T[];
    return { success: true, results, meta: { changes: 0 } };
  }

  async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
    const row = this.database.prepare(this.sql).get(...this.values.map(sqliteValue)) as Record<string, unknown> | undefined;
    if (!row) return null;
    return (column ? row[column] : row) as T;
  }
}

export class LocalD1Database {
  readonly raw: Database.Database;

  constructor(path: string) {
    this.raw = new Database(path);
    this.raw.pragma("journal_mode = WAL");
    this.raw.pragma("foreign_keys = ON");
    this.raw.pragma("busy_timeout = 5000");
    for (const databaseFile of [path, `${path}-wal`, `${path}-shm`]) {
      if (existsSync(databaseFile)) chmodSync(databaseFile, 0o600);
    }
  }

  prepare(sql: string): LocalD1PreparedStatement {
    return new LocalD1PreparedStatement(this.raw, sql);
  }

  async batch(statements: LocalD1PreparedStatement[]) {
    const execute = this.raw.transaction((items: LocalD1PreparedStatement[]) => items.map((item) => item.executeRun()));
    return execute(statements);
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  close(): void {
    this.raw.close();
  }
}
