/** MCP server から本物の API と D1 までを通した確認。 */
import { afterEach, beforeEach, expect, test } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { COMMAND_TYPES, validateDiagram, type Diagram, type DiagramOutline } from "@blocess/core";
import { createClient, createServer } from "@blocess/mcp";
import { createHarness, type Harness } from "./helpers.ts";

let h: Harness;
let agent: Client;
beforeEach(async () => {
  h = await createHarness();
  // MCP server の HTTP の呼び出しを、そのまま API に渡す
  const fetchApp = (async (url: string, init: RequestInit) => {
    const { pathname } = new URL(url);
    const body = typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    return h.call(init.method ?? "GET", pathname, body);
  }) as unknown as typeof fetch;
  const server = createServer(createClient({ url: "http://localhost", fetch: fetchApp }));
  const [a, b] = InMemoryTransport.createLinkedPair();
  agent = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), agent.connect(b)]);
});
afterEach(() => h.dispose());

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const result = (await agent.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  const text = result.content[0]?.text ?? "";
  if (result.isError) throw new Error(text);
  return JSON.parse(text) as T;
}

test("MCP の tool の一覧は、core が受け付ける命令と一致する", async () => {
  const { tools } = await agent.listTools();
  const names = tools.map((tool) => tool.name);
  expect(names.filter((name) => (COMMAND_TYPES as readonly string[]).includes(name))).toEqual([...COMMAND_TYPES]);
  expect(names.filter((name) => !(COMMAND_TYPES as readonly string[]).includes(name))).toEqual([
    "list_diagrams",
    "get_diagram",
    "create_diagram",
    "edit_diagram",
  ]);
});

test("Agent が図を作り、まとめて編集し、読み直せる", async () => {
  const created = await call<{ id: string; firstBlockId: string; url: string }>("create_diagram", { name: "請求書発行" });
  expect(created.url).toBe(`http://localhost/#/d/${created.id}`);

  const edited = await call<{ version: number; results: Record<string, string>[] }>("edit_diagram", {
    diagramId: created.id,
    commands: [
      { type: "update_block", blockId: created.firstBlockId, name: "雛形の準備", actor: "経理チーム", what: "雛形を用意する" },
      { type: "add_trigger", blockId: created.firstBlockId, kind: "schedule", text: "月に一度" },
      { type: "add_block", afterBlockId: created.firstBlockId, outcomeText: "雛形を共有する", name: "入力と提出", actor: "営業担当者", as: "submit" },
      { type: "add_outcome", blockId: "$submit", text: "請求書を送る", recipient: "取引先" },
      { type: "group_blocks", blockIds: [created.firstBlockId, "$submit"], name: "請求書発行業務" },
    ],
  });
  expect(edited.version).toBe(2);

  // 命令 1 つの tool でも続けて編集できる
  const submit = edited.results[2]?.blockId as string;
  const single = await call<{ version: number }>("update_block", { diagramId: created.id, blockId: submit, duration: { value: 2, unit: "hour" } });
  expect(single.version).toBe(3);

  const outline = await call<DiagramOutline & { version: number }>("get_diagram", { diagramId: created.id });
  expect(outline.version).toBe(3);
  expect(outline.actors.map((actor) => actor.name)).toEqual(["経理チーム", "営業担当者", "取引先"]);
  expect(outline.blocks).toHaveLength(1);
  expect(outline.blocks[0]).toMatchObject({ name: "請求書発行業務" });
  expect(outline.blocks[0]?.children?.[1]).toMatchObject({
    name: "入力と提出",
    actor: { name: "営業担当者" },
    duration: { value: 2, unit: "hour" },
    outcomes: [{ text: "請求書を送る", recipient: { name: "取引先" } }],
  });

  // 画面が読む API でも、壊れていない図として読める
  const stored = (await (await h.call("GET", `/api/diagrams/${created.id}`)).json()) as { diagram: Diagram };
  expect(validateDiagram(stored.diagram)).toEqual([]);

  const list = await call<{ canEdit: boolean; diagrams: { id: string }[] }>("list_diagrams", {});
  expect(list).toMatchObject({ canEdit: true, diagrams: [{ id: created.id }] });
});

test("失敗する命令は理由を返し、図は変わらない", async () => {
  const created = await call<{ id: string; firstBlockId: string }>("create_diagram", { name: "x" });
  await expect(
    call("edit_diagram", {
      diagramId: created.id,
      commands: [
        { type: "update_block", blockId: created.firstBlockId, name: "準備" },
        { type: "remove_block", blockId: created.firstBlockId },
      ],
    }),
  ).rejects.toThrow(/last-block.*命令 2/);
  const outline = await call<DiagramOutline>("get_diagram", { diagramId: created.id });
  expect(outline.blocks).toEqual([{ id: created.firstBlockId }]);
});

test("編集者でない利用者は、読めるが編集できない", async () => {
  const created = await call<{ id: string }>("create_diagram", { name: "x" });
  h.env.EDITOR_EMAILS = "";
  expect((await call<{ canEdit: boolean }>("list_diagrams", {})).canEdit).toBe(false);
  await expect(call("rename_diagram", { diagramId: created.id, name: "y" })).rejects.toThrow(/forbidden/);
});
