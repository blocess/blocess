import { readFileSync } from "node:fs";
import { Miniflare } from "miniflare";
import type { D1Database } from "@cloudflare/workers-types";
import { createApp, type AppDeps, type Env } from "../src/worker/app.ts";

const migration = readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");

export interface Harness {
  env: Env;
  clock: { now: Date };
  call(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response>;
  dispose(): Promise<void>;
}

/** 本物の D1 (Miniflare) に migration を当て、API を直接呼べるようにする。 */
export async function createHarness(vars: Partial<Env> = {}, deps: AppDeps = {}): Promise<Harness> {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response(null, { status: 404 }); } }",
    d1Databases: { DB: "test" },
  });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  const statements = migration
    .replace(/^--.*$/gm, "")
    .split(";")
    .map((sql) => sql.trim())
    .filter((sql) => sql !== "");
  await db.batch(statements.map((sql) => db.prepare(sql)));
  const clock = { now: new Date("2026-12-01T00:00:00Z") };
  const app = createApp({ now: () => clock.now, ...deps });
  const env: Env = { DB: db, DEV_USER_EMAIL: "editor@example.com", EDITOR_EMAILS: "editor@example.com", ...vars };
  return {
    env,
    clock,
    call: async (method, path, body, headers = {}) =>
      app.request(
        `http://localhost${path}`,
        {
          method,
          headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        env,
      ),
    dispose: () => mf.dispose(),
  };
}
