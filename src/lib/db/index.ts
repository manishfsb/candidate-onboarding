import { readdir, readFile, mkdir } from "node:fs/promises";
import path from "node:path";

export type Row = Record<string, unknown>;

/** One interface for Supabase and the local database. Pass jsonb values as JSON.stringify(...). */
export interface Db {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs everything in one transaction. Inside a transaction, joins the current one. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

type Runner = (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;

function insideTransaction(run: Runner): Db {
  const db: Db = {
    query: async <T>(sql: string, params: unknown[] = []) => (await run(sql, params)).rows as T[],
    tx: (fn) => fn(db),
  };
  return db;
}

async function openSupabase(url: string): Promise<Db> {
  const { Pool } = await import("pg");
  const ca = process.env.DATABASE_CA_CERT;
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const pool = new Pool({
    connectionString: url,
    max: 5,
    // Encrypted either way. Without the CA certificate the server's identity is not verified.
    ssl: local ? false : ca ? { ca } : { rejectUnauthorized: false },
  });
  pool.on("error", (error) => console.error("Idle database connection failed", error.message));
  return {
    query: async <T>(sql: string, params: unknown[] = []) =>
      (await pool.query(sql, params)).rows as T[],
    tx: async (fn) => {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query("begin");
        const result = await fn(insideTransaction((sql, params) => client.query(sql, params)));
        await client.query("commit");
        return result;
      } catch (error) {
        await client.query("rollback").catch((e: Error) => (broken = e));
        throw error;
      } finally {
        client.release(broken);
      }
    },
  };
}

/** A real Postgres running inside Node. `dataDir` undefined = in memory. */
export async function openLocal(dataDir?: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { btree_gist } = await import("@electric-sql/pglite/contrib/btree_gist");
  if (dataDir) await mkdir(dataDir, { recursive: true });
  const pg = await PGlite.create({ dataDir, extensions: { btree_gist } });
  return {
    query: async <T>(sql: string, params: unknown[] = []) =>
      (await pg.query(sql, params)).rows as T[],
    tx: (fn) => pg.transaction((t) => fn(insideTransaction((sql, params) => t.query(sql, params)))),
  };
}

/** Applies any migration in supabase/migrations that has not run yet. */
export async function migrate(db: Db) {
  const dir = path.join(process.cwd(), "supabase", "migrations");
  await db.query("create table if not exists app_migrations (name text primary key, applied_at timestamptz default now())");
  await db.query("alter table app_migrations enable row level security");
  const done = new Set((await db.query<{ name: string }>("select name from app_migrations")).map((r) => r.name));
  for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    const statements = splitSql(await readFile(path.join(dir, name), "utf8"));
    await db.tx(async (t) => {
      for (const statement of statements) await t.query(statement);
      await t.query("insert into app_migrations (name) values ($1)", [name]);
    });
  }
}

/** Splits on semicolons, leaving quoted text, comments and $$ function bodies alone. */
export function splitSql(sql: string): string[] {
  const parts = sql.match(/\$\$[\s\S]*?\$\$|'(?:[^']|'')*'|--[^\n]*|;|[^;'$-]+|[$-]/g) ?? [];
  const statements: string[] = [];
  let current = "";
  for (const part of parts) {
    if (part === ";") {
      statements.push(current.trim());
      current = "";
    } else if (!part.startsWith("--")) current += part;
  }
  statements.push(current.trim());
  return statements.filter(Boolean);
}

// Kept on globalThis so hot reloads in development reuse the same connection.
const store = globalThis as unknown as { __db?: Promise<Db> };

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) return openSupabase(url);
  if (process.env.VERCEL) throw new Error("DATABASE_URL must be set when deployed");
  const db = await openLocal(path.join(process.cwd(), ".data", "postgres"));
  await migrate(db);
  const { seed } = await import("./seed");
  await seed(db);
  return db;
}

export function getDb(): Promise<Db> {
  store.__db ??= open().catch((error) => {
    store.__db = undefined;
    throw error;
  });
  return store.__db;
}

/** Postgres error helpers, for turning a refused write into a clear message. */
export function pgError(error: unknown): { code?: string; constraint?: string } {
  const e = error as { code?: string; constraint?: string } | null;
  return { code: e?.code, constraint: e?.constraint };
}
export const isOverlap = (error: unknown) => pgError(error).code === "23P01";
export const isDuplicate = (error: unknown, constraint?: string) =>
  pgError(error).code === "23505" && (!constraint || pgError(error).constraint === constraint);
