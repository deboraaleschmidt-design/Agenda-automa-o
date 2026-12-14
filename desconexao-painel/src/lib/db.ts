import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import {
  pgSslOptions,
  resolveDatabaseUrl,
  resolveMigrationUrl,
} from "./db-config";

const databaseUrl = resolveDatabaseUrl();
const cache = globalThis as unknown as {
  dbPool?: pg.Pool;
  dbMigrated?: Promise<void>;
  dbLocal?: Promise<PGlite>;
};

export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  if (databaseUrl !== "") {
    await ensurePostgresMigrations();
    cache.dbPool ??= new pg.Pool({
      connectionString: databaseUrl,
      max: 5,
      ssl: pgSslOptions(),
    });
    return (await cache.dbPool.query(text, params)).rows as T[];
  }
  cache.dbLocal ??= startLocal().catch((error: unknown) => {
    cache.dbLocal = undefined;
    throw error;
  });
  return (await (await cache.dbLocal).query<T>(text, params)).rows;
}

async function ensurePostgresMigrations(): Promise<void> {
  if (!cache.dbMigrated) {
    cache.dbMigrated = runPostgresMigrations().catch((error: unknown) => {
      cache.dbMigrated = undefined;
      throw error;
    });
  }
  await cache.dbMigrated;
}

async function runPostgresMigrations(): Promise<void> {
  const migrationUrl = resolveMigrationUrl();
  if (!migrationUrl) return;

  const files = (await readdir("migrations").catch(() => []))
    .filter((f) => f.endsWith(".sql"))
    .sort();
  if (files.length === 0) return;

  const client = new pg.Client({
    connectionString: migrationUrl,
    connectionTimeoutMillis: 15_000,
    ssl: pgSslOptions(),
  });
  await client.connect();
  try {
    await client.query("set lock_timeout = '60s'");
    await client.query("select pg_advisory_lock(7272741)");
    await client.query(
      "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    const done = new Set(
      (
        await client.query<{ name: string }>(
          "select name from schema_migrations",
        )
      ).rows.map((r) => r.name),
    );
    for (const file of files.filter((f) => !done.has(f))) {
      await client.query("begin");
      try {
        await client.query(await readFile(`migrations/${file}`, "utf8"));
        await client.query("insert into schema_migrations (name) values ($1)", [
          file,
        ]);
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
    }
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function startLocal(): Promise<PGlite> {
  const db = new PGlite();
  try {
    await db.exec(
      "create table if not exists schema_migrations (name text primary key)",
    );
    const done = new Set(
      (
        await db.query<{ name: string }>("select name from schema_migrations")
      ).rows.map((r) => r.name),
    );
    const files = (await readdir("migrations").catch(() => []))
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of files.filter((f) => !done.has(f))) {
      const migration = await readFile(`migrations/${file}`, "utf8");
      await db.exec(migration);
      await db.query("insert into schema_migrations (name) values ($1)", [
        file,
      ]);
    }
    return db;
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
}
