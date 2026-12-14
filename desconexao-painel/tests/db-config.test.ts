import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import {
  pgSslOptions,
  resolveDatabaseUrl,
  resolveMigrationUrl,
  toUnpooledConnectionString,
  type DbEnv,
} from "../src/lib/db-config";

test("resolveDatabaseUrl: EXTERNAL_DATABASE_URL tem prioridade sobre DATABASE_URL", () => {
  const env: DbEnv = {
    EXTERNAL_DATABASE_URL:
      "postgresql://u:p@ep-x-pooler.c-2.sa-east-1.aws.neon.tech/neondb?sslmode=require",
    DATABASE_URL: "postgresql://platform/db",
  };
  assert.equal(resolveDatabaseUrl(env), env.EXTERNAL_DATABASE_URL);
  assert.equal(
    resolveDatabaseUrl({ DATABASE_URL: "postgresql://platform/db" }),
    "postgresql://platform/db",
  );
  assert.equal(resolveDatabaseUrl({}), "");
  assert.equal(
    resolveDatabaseUrl({
      EXTERNAL_DATABASE_URL: "  ",
      DATABASE_URL: " postgresql://only ",
    }),
    "postgresql://only",
  );
});

test("toUnpooledConnectionString: remove -pooler do host sem alterar credenciais", () => {
  const pooled =
    "postgresql://neondb_owner:segredo@ep-abc-pooler.c-2.sa-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require";
  const unpooled = toUnpooledConnectionString(pooled);
  const u = new URL(unpooled);
  assert.equal(u.hostname, "ep-abc.c-2.sa-east-1.aws.neon.tech");
  assert.equal(u.username, "neondb_owner");
  assert.equal(u.password, "segredo");
  assert.equal(u.pathname, "/neondb");
  assert.equal(u.searchParams.get("sslmode"), "require");
  assert.equal(
    toUnpooledConnectionString(
      "postgresql://u:p@ep-abc.c-2.sa-east-1.aws.neon.tech/neondb",
    ),
    "postgresql://u:p@ep-abc.c-2.sa-east-1.aws.neon.tech/neondb",
  );
});

test("resolveMigrationUrl: UNPOOLED explícito ou derivado do escolhido", () => {
  assert.equal(
    resolveMigrationUrl({
      DATABASE_URL_UNPOOLED: "postgresql://direct/db",
      EXTERNAL_DATABASE_URL:
        "postgresql://u:p@ep-x-pooler.c-2.sa-east-1.aws.neon.tech/neondb",
    }),
    "postgresql://direct/db",
  );
  const derived = resolveMigrationUrl({
    EXTERNAL_DATABASE_URL:
      "postgresql://u:p@ep-x-pooler.c-2.sa-east-1.aws.neon.tech/neondb",
  });
  assert.equal(
    new URL(derived).hostname,
    "ep-x.c-2.sa-east-1.aws.neon.tech",
  );
});

test("pgSslOptions: SSL obrigatório só com EXTERNAL ou host neon.tech", () => {
  assert.deepEqual(
    pgSslOptions({
      EXTERNAL_DATABASE_URL: "postgresql://u:p@ep-x.neon.tech/neondb",
    }),
    { rejectUnauthorized: true },
  );
  assert.deepEqual(
    pgSslOptions({
      DATABASE_URL: "postgresql://u:p@ep-x.neon.tech/neondb",
    }),
    { rejectUnauthorized: true },
  );
  assert.equal(
    pgSslOptions({ DATABASE_URL: "postgresql://platform.internal/db" }),
    undefined,
  );
});

test("migrações 001/002 são idempotentes no PGlite (duas aplicações)", async () => {
  const db = new PGlite();
  try {
    const applyOnce = async () => {
      await db.exec(
        "create table if not exists schema_migrations (name text primary key)",
      );
      const done = new Set(
        (
          await db.query<{ name: string }>(
            "select name from schema_migrations",
          )
        ).rows.map((r) => r.name),
      );
      const files = (await readdir("migrations"))
        .filter((f) => f.endsWith(".sql"))
        .sort();
      assert.deepEqual(files, [
        "001_init.sql",
        "002_opcao_a_operacional.sql",
      ]);
      for (const file of files.filter((f) => !done.has(f))) {
        await db.exec(await readFile(`migrations/${file}`, "utf8"));
        await db.query("insert into schema_migrations (name) values ($1)", [
          file,
        ]);
      }
    };

    await applyOnce();
    await applyOnce();

    const applied = (
      await db.query<{ name: string }>(
        "select name from schema_migrations order by name",
      )
    ).rows.map((r) => r.name);
    assert.deepEqual(applied, [
      "001_init.sql",
      "002_opcao_a_operacional.sql",
    ]);

    const tables = (
      await db.query<{ tablename: string }>(
        `select tablename from pg_tables
         where schemaname = 'public'
         order by tablename`,
      )
    ).rows.map((r) => r.tablename);
    for (const t of [
      "empresas",
      "painel_snapshots",
      "usuarios",
      "tecnicos",
      "tecnico_vinculo_hist",
      "atividades",
      "retornos",
      "lpu_precos",
      "snapshots_diarios",
      "snapshots_mensais",
      "sync_runs",
      "schema_migrations",
    ]) {
      assert.ok(tables.includes(t), `falta tabela ${t}`);
    }
  } finally {
    await db.close();
  }
});
