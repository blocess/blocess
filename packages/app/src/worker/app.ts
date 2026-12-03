/**
 * 保存用の API。図 1 つを JSON 1 件で D1 に持ち、version 番号で上書きを防ぐ。
 * 読むのは Cloudflare Access を通った全員、書くのは EDITOR_EMAILS の人だけ。
 */
import { Hono, type Context } from "hono";
import type { D1Database } from "@cloudflare/workers-types";
import {
  CoreError,
  applyCommands,
  createDiagram,
  createRandomIdGenerator,
  describeDiagram,
  duplicateDiagram,
  parseDiagram,
  type Diagram,
} from "@blocess/core";
import { authenticate, remoteKeyResolver, type AuthEnv, type KeyResolver, type User } from "./auth.ts";

export interface Env extends AuthEnv {
  DB: D1Database;
}

export interface AppDeps {
  resolveKey?: KeyResolver;
  now?: () => Date;
}

/** 自動の控えを残す最短の間隔 */
export const AUTO_SNAPSHOT_INTERVAL_MS = 10 * 60 * 1000;
/** 図 1 つあたりに残す自動の控えの数 */
export const AUTO_SNAPSHOT_KEEP = 50;
/** 命令での編集が、ほかの保存とぶつかったときにやり直す回数 */
const COMMAND_ATTEMPTS = 3;
/** request の本文の上限 (D1 の 1 行の上限 2 MB より小さくする) */
const MAX_BODY_LENGTH = 1_500_000;

type AppContext = Context<{ Bindings: Env; Variables: { user: User } }>;

class HttpError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 413,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

interface DiagramRow {
  id: string;
  name: string;
  data: string;
  version: number;
  updated_at: string;
}

/**
 * 保存済みの図を読む。以前の形 (登場人物にアイコンと色がない) で保存された図は、いまの形に直して返す。
 * 検査に通らない場合も、開けなくなるよりはよいので、保存されている内容をそのまま返す。
 */
function readStored(data: string): Diagram {
  try {
    return parseDiagram(data);
  } catch {
    return JSON.parse(data) as Diagram;
  }
}

export function createApp(deps: AppDeps = {}) {
  const resolveKey = deps.resolveKey ?? remoteKeyResolver;
  const now = () => (deps.now?.() ?? new Date()).toISOString();
  const ids = createRandomIdGenerator();
  const app = new Hono<{ Bindings: Env; Variables: { user: User } }>();

  app.onError((error, c) => {
    if (error instanceof HttpError) {
      return c.json({ error: error.code, message: error.message, ...error.extra }, error.status);
    }
    if (error instanceof CoreError) return c.json({ error: error.code, message: error.message }, 400);
    console.error(error);
    return c.json({ error: "internal", message: "処理に失敗しました" }, 500);
  });

  app.use("/api/*", async (c, next) => {
    const user = await authenticate(c.req.raw, c.env, resolveKey);
    if (!user) return c.json({ error: "unauthorized", message: "利用者を確認できません" }, 401);
    c.set("user", user);
    if (c.req.method !== "GET") {
      if (!user.canEdit) throw new HttpError(403, "forbidden", "編集する権限がありません");
      // 別の site からの書き込みを断る
      const origin = c.req.header("Origin");
      if (origin && new URL(origin).host !== new URL(c.req.url).host) {
        throw new HttpError(403, "forbidden", "別の site からの操作はできません");
      }
    }
    await next();
  });

  async function readJson(c: AppContext): Promise<Record<string, unknown>> {
    const text = await c.req.text();
    if (text.length > MAX_BODY_LENGTH) throw new HttpError(413, "too-large", "図が大きすぎます");
    if (text === "") return {};
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new HttpError(400, "invalid-format", "JSON として読み込めません");
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new HttpError(400, "invalid-format", "本文の形が違います");
    }
    return value as Record<string, unknown>;
  }

  async function findDiagram(c: AppContext, id: string): Promise<DiagramRow> {
    const row = await c.env.DB.prepare("SELECT id, name, data, version, updated_at FROM diagrams WHERE id = ?")
      .bind(id)
      .first<DiagramRow>();
    if (!row) throw new HttpError(404, "not-found", "図が見つかりません");
    return row;
  }

  async function insertDiagram(c: AppContext, diagram: Diagram) {
    const at = now();
    await c.env.DB.prepare(
      "INSERT INTO diagrams (id, name, data, version, created_at, updated_at, updated_by) VALUES (?, ?, ?, 1, ?, ?, ?)",
    )
      .bind(diagram.id, diagram.name, JSON.stringify(diagram), at, at, c.get("user").email)
      .run();
    return c.json({ diagram, version: 1, updatedAt: at }, 201);
  }

  function snapshotInsert(c: AppContext, diagramId: string, kind: "auto" | "named", name: string, data: string) {
    return c.env.DB.prepare(
      "INSERT INTO snapshots (id, diagram_id, kind, name, data, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).bind(ids(), diagramId, kind, name, data, now(), c.get("user").email);
  }

  function pruneAutoSnapshots(c: AppContext, diagramId: string) {
    return c.env.DB.prepare(
      `DELETE FROM snapshots WHERE diagram_id = ?1 AND kind = 'auto' AND id NOT IN (
         SELECT id FROM snapshots WHERE diagram_id = ?1 AND kind = 'auto' ORDER BY created_at DESC, rowid DESC LIMIT ?2
       )`,
    ).bind(diagramId, AUTO_SNAPSHOT_KEEP);
  }

  /** 図を書き換える。version が合わなければ 409。force なら間隔に関係なく、書き換える前の内容を控えに残す。 */
  async function writeDiagram(c: AppContext, current: DiagramRow, baseVersion: number, next: Diagram, force: boolean) {
    const conflict = () =>
      new HttpError(409, "conflict", "ほかの画面で更新されています", { version: current.version });
    if (current.version !== baseVersion) throw conflict();
    let keepPrevious = force;
    if (!keepPrevious) {
      const last = await c.env.DB.prepare(
        "SELECT created_at FROM snapshots WHERE diagram_id = ? AND kind = 'auto' ORDER BY created_at DESC LIMIT 1",
      )
        .bind(current.id)
        .first<{ created_at: string }>();
      keepPrevious = !last || Date.parse(now()) - Date.parse(last.created_at) >= AUTO_SNAPSHOT_INTERVAL_MS;
    }
    const at = now();
    const update = c.env.DB.prepare(
      "UPDATE diagrams SET name = ?, data = ?, version = version + 1, updated_at = ?, updated_by = ? WHERE id = ? AND version = ?",
    ).bind(next.name, JSON.stringify(next), at, c.get("user").email, current.id, baseVersion);
    // update を先頭に置き、結果の changes で競合を見分ける
    const results = await c.env.DB.batch([
      update,
      ...(keepPrevious ? [snapshotInsert(c, current.id, "auto", "", current.data), pruneAutoSnapshots(c, current.id)] : []),
    ]);
    if (results[0]?.meta.changes !== 1) throw conflict();
    return { version: baseVersion + 1, updatedAt: at };
  }

  app.get("/api/me", (c) => c.json(c.get("user")));

  app.get("/api/diagrams", async (c) => {
    const { results } = await c.env.DB.prepare(
      "SELECT id, name, version, updated_at FROM diagrams ORDER BY updated_at DESC",
    ).all<Omit<DiagramRow, "data">>();
    return c.json(results.map((row) => ({ id: row.id, name: row.name, version: row.version, updatedAt: row.updated_at })));
  });

  /** 新しい図を作る。diagram を渡すと、書き出した JSON の読み込みになる。 */
  app.post("/api/diagrams", async (c) => {
    const body = await readJson(c);
    if (body.diagram !== undefined) {
      return insertDiagram(c, { ...parseDiagram(body.diagram), id: ids() });
    }
    return insertDiagram(c, createDiagram(ids, typeof body.name === "string" ? body.name : ""));
  });

  app.get("/api/diagrams/:id", async (c) => {
    const row = await findDiagram(c, c.req.param("id"));
    return c.json({ diagram: readStored(row.data), version: row.version, updatedAt: row.updated_at });
  });

  app.put("/api/diagrams/:id", async (c) => {
    const id = c.req.param("id");
    const body = await readJson(c);
    if (typeof body.baseVersion !== "number") throw new HttpError(400, "invalid-format", "baseVersion がありません");
    const diagram = parseDiagram(body.diagram);
    if (diagram.id !== id) throw new HttpError(400, "invalid-format", "図の ID が一致しません");
    return c.json(await writeDiagram(c, await findDiagram(c, id), body.baseVersion, diagram, false));
  });

  /** いまの version だけを返す。開いている画面が、ほかからの更新に気づくために使う。 */
  app.get("/api/diagrams/:id/version", async (c) => {
    const row = await c.env.DB.prepare("SELECT version FROM diagrams WHERE id = ?")
      .bind(c.req.param("id"))
      .first<{ version: number }>();
    if (!row) throw new HttpError(404, "not-found", "図が見つかりません");
    return c.json({ version: row.version });
  });

  /** 図の要約。入れ子を木にし、未入力の欄を省いた形 (AI Agent などが読む用)。 */
  app.get("/api/diagrams/:id/outline", async (c) => {
    const row = await findDiagram(c, c.req.param("id"));
    return c.json({ outline: describeDiagram(readStored(row.data)), version: row.version, updatedAt: row.updated_at });
  });

  /**
   * 編集の命令を当てる。読む・当てる・書くを server の中で行うので、呼ぶ側は version を持たなくてよい。
   * ほかの保存とぶつかったら、最新の内容に当て直す。
   */
  app.post("/api/diagrams/:id/commands", async (c) => {
    const id = c.req.param("id");
    const body = await readJson(c);
    for (let attempt = 1; ; attempt++) {
      const row = await findDiagram(c, id);
      const applied = applyCommands(parseDiagram(row.data), ids, body.commands);
      try {
        const saved = await writeDiagram(c, row, row.version, applied.diagram, false);
        return c.json({ ...saved, results: applied.results });
      } catch (error) {
        if (!(error instanceof HttpError && error.status === 409) || attempt >= COMMAND_ATTEMPTS) throw error;
      }
    }
  });

  app.delete("/api/diagrams/:id", async (c) => {
    const id = c.req.param("id");
    await findDiagram(c, id);
    await c.env.DB.batch([
      c.env.DB.prepare("DELETE FROM snapshots WHERE diagram_id = ?").bind(id),
      c.env.DB.prepare("DELETE FROM diagrams WHERE id = ?").bind(id),
    ]);
    return c.json({ ok: true });
  });

  app.post("/api/diagrams/:id/duplicate", async (c) => {
    const row = await findDiagram(c, c.req.param("id"));
    const source = readStored(row.data);
    return insertDiagram(c, duplicateDiagram(source, ids, `${source.name} のコピー`));
  });

  app.get("/api/diagrams/:id/snapshots", async (c) => {
    const id = c.req.param("id");
    await findDiagram(c, id);
    const { results } = await c.env.DB.prepare(
      "SELECT id, kind, name, created_at FROM snapshots WHERE diagram_id = ? ORDER BY created_at DESC, rowid DESC",
    )
      .bind(id)
      .all<{ id: string; kind: "auto" | "named"; name: string; created_at: string }>();
    return c.json(results.map((row) => ({ id: row.id, kind: row.kind, name: row.name, createdAt: row.created_at })));
  });

  /** いまの内容を、名前を付けて控えに残す。 */
  app.post("/api/diagrams/:id/snapshots", async (c) => {
    const row = await findDiagram(c, c.req.param("id"));
    const body = await readJson(c);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name === "") throw new HttpError(400, "invalid-value", "控えの名前を入力してください");
    await snapshotInsert(c, row.id, "named", name, row.data).run();
    return c.json({ ok: true }, 201);
  });

  app.get("/api/diagrams/:id/snapshots/:snapshotId", async (c) => {
    const row = await c.env.DB.prepare("SELECT data FROM snapshots WHERE id = ? AND diagram_id = ?")
      .bind(c.req.param("snapshotId"), c.req.param("id"))
      .first<{ data: string }>();
    if (!row) throw new HttpError(404, "not-found", "控えが見つかりません");
    return c.json({ diagram: readStored(row.data) });
  });

  /** 控えの内容に戻す。戻す前の内容は自動の控えに残す。 */
  app.post("/api/diagrams/:id/snapshots/:snapshotId/restore", async (c) => {
    const current = await findDiagram(c, c.req.param("id"));
    const body = await readJson(c);
    if (typeof body.baseVersion !== "number") throw new HttpError(400, "invalid-format", "baseVersion がありません");
    const snapshot = await c.env.DB.prepare("SELECT data FROM snapshots WHERE id = ? AND diagram_id = ?")
      .bind(c.req.param("snapshotId"), current.id)
      .first<{ data: string }>();
    if (!snapshot) throw new HttpError(404, "not-found", "控えが見つかりません");
    const diagram = parseDiagram(snapshot.data);
    const saved = await writeDiagram(c, current, body.baseVersion, diagram, true);
    return c.json({ diagram, ...saved });
  });

  app.all("/api/*", () => {
    throw new HttpError(404, "not-found", "見つかりません");
  });

  return app;
}
