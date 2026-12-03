import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { updateBlock, type Diagram, type Id } from "@blocess/core";
import { AUTO_SNAPSHOT_KEEP } from "../src/worker/app.ts";
import { createHarness, type Harness } from "./helpers.ts";

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(() => h.dispose());

interface Saved {
  diagram: Diagram;
  version: number;
}

async function create(name = "請求書発行"): Promise<Saved> {
  const response = await h.call("POST", "/api/diagrams", { name });
  expect(response.status).toBe(201);
  return (await response.json()) as Saved;
}

function edit(diagram: Diagram, what: string): Diagram {
  return updateBlock(diagram, diagram.rootIds[0] as Id, { what });
}

describe("図の保存", () => {
  test("作った図は空のブロック 1 つで始まり、一覧に出る", async () => {
    const { diagram, version } = await create();
    expect(version).toBe(1);
    expect(diagram.rootIds).toHaveLength(1);
    const list = (await (await h.call("GET", "/api/diagrams")).json()) as { id: string; name: string }[];
    expect(list).toEqual([expect.objectContaining({ id: diagram.id, name: "請求書発行" })]);
  });

  test("保存すると version が 1 つ進み、読み直すと内容が戻る", async () => {
    const { diagram } = await create();
    const response = await h.call("PUT", `/api/diagrams/${diagram.id}`, { diagram: edit(diagram, "雛形を用意する"), baseVersion: 1 });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ version: 2 });
    const loaded = (await (await h.call("GET", `/api/diagrams/${diagram.id}`)).json()) as Saved;
    expect(loaded.version).toBe(2);
    expect(loaded.diagram.blocks[diagram.rootIds[0] as Id]?.what).toBe("雛形を用意する");
  });

  test("古い version からの保存は 409 になり、内容は変わらない", async () => {
    const { diagram } = await create();
    await h.call("PUT", `/api/diagrams/${diagram.id}`, { diagram: edit(diagram, "先の保存"), baseVersion: 1 });
    const response = await h.call("PUT", `/api/diagrams/${diagram.id}`, { diagram: edit(diagram, "後の保存"), baseVersion: 1 });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "conflict", version: 2 });
    const loaded = (await (await h.call("GET", `/api/diagrams/${diagram.id}`)).json()) as Saved;
    expect(loaded.diagram.blocks[diagram.rootIds[0] as Id]?.what).toBe("先の保存");
  });

  test("壊れた図は 400 で断る", async () => {
    const { diagram } = await create();
    const broken = { ...diagram, rootIds: ["存在しない"] };
    const response = await h.call("PUT", `/api/diagrams/${diagram.id}`, { diagram: broken, baseVersion: 1 });
    expect(response.status).toBe(400);
    const other = await h.call("PUT", `/api/diagrams/${diagram.id}`, { diagram: { ...diagram, id: "別の図" }, baseVersion: 1 });
    expect(other.status).toBe(400);
  });

  test("複製は別の ID になり、元の図を変えても影響を受けない", async () => {
    const { diagram } = await create();
    const copy = (await (await h.call("POST", `/api/diagrams/${diagram.id}/duplicate`)).json()) as Saved;
    expect(copy.diagram.id).not.toBe(diagram.id);
    expect(copy.diagram.name).toBe("請求書発行 のコピー");
    await h.call("PUT", `/api/diagrams/${diagram.id}`, { diagram: edit(diagram, "元だけ変更"), baseVersion: 1 });
    const loaded = (await (await h.call("GET", `/api/diagrams/${copy.diagram.id}`)).json()) as Saved;
    expect(Object.values(loaded.diagram.blocks).map((b) => b.what)).toEqual([""]);
  });

  test("書き出した JSON を読み込むと、新しい ID の図になる", async () => {
    const { diagram } = await create();
    const response = await h.call("POST", "/api/diagrams", { diagram: edit(diagram, "読み込んだ内容") });
    expect(response.status).toBe(201);
    const imported = (await response.json()) as Saved;
    expect(imported.diagram.id).not.toBe(diagram.id);
    expect(imported.diagram.blocks[diagram.rootIds[0] as Id]?.what).toBe("読み込んだ内容");
    expect((await h.call("POST", "/api/diagrams", { diagram: { 形: "違う" } })).status).toBe(400);
  });

  test("削除すると、図も控えも消える", async () => {
    const { diagram } = await create();
    await h.call("POST", `/api/diagrams/${diagram.id}/snapshots`, { name: "初版" });
    expect((await h.call("DELETE", `/api/diagrams/${diagram.id}`)).status).toBe(200);
    expect((await h.call("GET", `/api/diagrams/${diagram.id}`)).status).toBe(404);
    const rows = await h.env.DB.prepare("SELECT COUNT(*) AS n FROM snapshots").first<{ n: number }>();
    expect(rows?.n).toBe(0);
  });
});

describe("以前の形で保存された図", () => {
  test("登場人物にアイコンと色がない図も、いまの形に直して返す", async () => {
    const { diagram } = await create();
    const old = { ...diagram, actors: { a1: { id: "a1", name: "取引先", kind: "external" } }, actorOrder: ["a1"] };
    await h.env.DB.prepare("UPDATE diagrams SET data = ? WHERE id = ?").bind(JSON.stringify(old), diagram.id).run();
    const loaded = (await (await h.call("GET", `/api/diagrams/${diagram.id}`)).json()) as Saved;
    expect(loaded.diagram.actors.a1).toEqual({ id: "a1", name: "取引先", kind: "external", icon: null });
  });
});

describe("控え", () => {
  interface Snapshot {
    id: string;
    kind: string;
    name: string;
  }
  const list = async (id: string) => (await (await h.call("GET", `/api/diagrams/${id}/snapshots`)).json()) as Snapshot[];

  test("自動の控えは、前の控えから 10 分たつまで増えない", async () => {
    const { diagram } = await create();
    const save = async (what: string, baseVersion: number) =>
      expect((await h.call("PUT", `/api/diagrams/${diagram.id}`, { diagram: edit(diagram, what), baseVersion })).status).toBe(200);
    await save("1 回目", 1);
    expect(await list(diagram.id)).toHaveLength(1);
    h.clock.now = new Date("2026-12-01T00:09:00Z");
    await save("2 回目", 2);
    expect(await list(diagram.id)).toHaveLength(1);
    h.clock.now = new Date("2026-12-01T00:10:00Z");
    await save("3 回目", 3);
    const snapshots = await list(diagram.id);
    expect(snapshots).toHaveLength(2);
    // 新しいほうの控えは、3 回目で上書きされる直前の内容
    const latest = (await (await h.call("GET", `/api/diagrams/${diagram.id}/snapshots/${snapshots[0]?.id}`)).json()) as Saved;
    expect(latest.diagram.blocks[diagram.rootIds[0] as Id]?.what).toBe("2 回目");
  });

  test("自動の控えは決まった数だけ残り、名前付きの控えは消えない", async () => {
    const { diagram } = await create();
    await h.call("POST", `/api/diagrams/${diagram.id}/snapshots`, { name: "残すもの" });
    for (let i = 0; i < AUTO_SNAPSHOT_KEEP + 3; i++) {
      h.clock.now = new Date(Date.parse("2026-12-01T01:00:00Z") + i * 11 * 60 * 1000);
      await h.call("PUT", `/api/diagrams/${diagram.id}`, { diagram: edit(diagram, `${i}`), baseVersion: i + 1 });
    }
    const snapshots = await list(diagram.id);
    expect(snapshots.filter((s) => s.kind === "auto")).toHaveLength(AUTO_SNAPSHOT_KEEP);
    expect(snapshots.filter((s) => s.kind === "named").map((s) => s.name)).toEqual(["残すもの"]);
  });

  test("控えに戻すと内容が戻り、戻す前の内容も控えに残る", async () => {
    const { diagram } = await create();
    await h.call("PUT", `/api/diagrams/${diagram.id}`, { diagram: edit(diagram, "よい状態"), baseVersion: 1 });
    await h.call("POST", `/api/diagrams/${diagram.id}/snapshots`, { name: "よい状態" });
    await h.call("PUT", `/api/diagrams/${diagram.id}`, { diagram: edit(diagram, "壊した状態"), baseVersion: 2 });
    const named = (await list(diagram.id)).find((s) => s.kind === "named") as Snapshot;

    const stale = await h.call("POST", `/api/diagrams/${diagram.id}/snapshots/${named.id}/restore`, { baseVersion: 2 });
    expect(stale.status).toBe(409);
    const response = await h.call("POST", `/api/diagrams/${diagram.id}/snapshots/${named.id}/restore`, { baseVersion: 3 });
    expect(response.status).toBe(200);
    const restored = (await response.json()) as Saved;
    expect(restored.version).toBe(4);
    expect(restored.diagram.blocks[diagram.rootIds[0] as Id]?.what).toBe("よい状態");

    const autos = (await list(diagram.id)).filter((s) => s.kind === "auto");
    const kept = (await (await h.call("GET", `/api/diagrams/${diagram.id}/snapshots/${autos[0]?.id}`)).json()) as Saved;
    expect(kept.diagram.blocks[diagram.rootIds[0] as Id]?.what).toBe("壊した状態");
  });

  test("名前のない控えは作れない", async () => {
    const { diagram } = await create();
    expect((await h.call("POST", `/api/diagrams/${diagram.id}/snapshots`, { name: "  " })).status).toBe(400);
  });
});

describe("権限", () => {
  test("編集者でない人は読めるが、書けない", async () => {
    const { diagram } = await create();
    h.env.DEV_USER_EMAIL = "viewer@example.com";
    expect(await (await h.call("GET", "/api/me")).json()).toEqual({ email: "viewer@example.com", canEdit: false });
    expect((await h.call("GET", `/api/diagrams/${diagram.id}`)).status).toBe(200);
    expect((await h.call("POST", "/api/diagrams", { name: "x" })).status).toBe(403);
    expect((await h.call("PUT", `/api/diagrams/${diagram.id}`, { diagram, baseVersion: 1 })).status).toBe(403);
    expect((await h.call("DELETE", `/api/diagrams/${diagram.id}`)).status).toBe(403);
    expect((await h.call("POST", `/api/diagrams/${diagram.id}/snapshots`, { name: "x" })).status).toBe(403);
  });

  test("別の site からの書き込みは断る", async () => {
    const response = await h.call("POST", "/api/diagrams", { name: "x" }, { Origin: "https://evil.example" });
    expect(response.status).toBe(403);
    const same = await h.call("POST", "/api/diagrams", { name: "x" }, { Origin: "http://localhost" });
    expect(same.status).toBe(201);
  });
});

