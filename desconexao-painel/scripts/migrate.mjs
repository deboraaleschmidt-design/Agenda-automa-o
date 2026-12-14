import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

/**
 * Prefer EXTERNAL_DATABASE_URL (Neon) → DATABASE_URL (plataforma).
 * DDL usa host sem "-pooler" (DATABASE_URL_UNPOOLED ou derivado).
 */
function resolveDatabaseUrl() {
  const external = process.env.EXTERNAL_DATABASE_URL?.trim() ?? "";
  if (external) return external;
  return process.env.DATABASE_URL?.trim() ?? "";
}

function toUnpooledConnectionString(url) {
  const raw = url.trim();
  if (!raw) return raw;
  try {
    const u = new URL(raw);
    if (u.hostname.includes("-pooler.")) {
      u.hostname = u.hostname.replace("-pooler.", ".");
    }
    return u.toString();
  } catch {
    return raw.replace(/-pooler\./g, ".");
  }
}

function resolveMigrationUrl() {
  const unpooled = process.env.DATABASE_URL_UNPOOLED?.trim() ?? "";
  if (unpooled) return unpooled;
  const chosen = resolveDatabaseUrl();
  return chosen ? toUnpooledConnectionString(chosen) : "";
}

const url = resolveDatabaseUrl();
const files = (await readdir("migrations").catch(() => []))
  .filter((f) => f.endsWith(".sql"))
  .sort();
if (url === "" || files.length === 0) {
  console.log("migrate: nothing to do");
  process.exit(0);
}

const connectionString = resolveMigrationUrl();
const useNeonSsl =
  Boolean(process.env.EXTERNAL_DATABASE_URL?.trim()) ||
  /neon\.tech/i.test(connectionString);

async function connectWithRetry(attempts = 6) {
  let lastError;
  for (let i = 1; i <= attempts; i++) {
    const client = new pg.Client({
      connectionString,
      connectionTimeoutMillis: 15_000,
      ...(useNeonSsl ? { ssl: { rejectUnauthorized: true } } : {}),
    });
    try {
      await client.connect();
      return client;
    } catch (error) {
      lastError = error;
      try {
        await client.end().catch(() => {});
      } catch {
        /* ignore */
      }
      const waitMs = Math.min(1000 * 2 ** (i - 1), 16_000);
      console.warn(
        `migrate: connect failed (attempt ${i}/${attempts}): ${error?.code || error?.message || error}; retry in ${waitMs}ms`,
      );
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  throw lastError;
}

const client = await connectWithRetry();
try {
  await client.query("set lock_timeout = '60s'");
  await client.query("select pg_advisory_lock(7272741)");
  await client.query(
    "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set(
    (await client.query("select name from schema_migrations")).rows.map(
      (r) => r.name,
    ),
  );
  for (const file of files.filter((f) => !done.has(f))) {
    await client.query("begin");
    try {
      await client.query(await readFile(`migrations/${file}`, "utf8"));
      await client.query("insert into schema_migrations (name) values ($1)", [
        file,
      ]);
      await client.query("commit");
      console.log(`migrate: applied ${file}`);
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  }
  console.log("migrate: ok");
} finally {
  await client.end();
}
