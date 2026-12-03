import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createClient, createServer } from "../src/server.js";
import { COMMANDS } from "../src/commands.js";

/** 決まった応答を返し、受けた request を覚える fetch */
function stubFetch(/** @type {(url: string, init: RequestInit) => Response} */ respond) {
  /** @type {{ url: string; init: RequestInit }[]} */
  const calls = [];
  const fetch = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
    calls.push({ url, init });
    return respond(url, init);
  };
  return { fetch: /** @type {typeof globalThis.fetch} */ (/** @type {unknown} */ (fetch)), calls };
}

async function connect(/** @type {typeof fetch} */ fetch, options = {}) {
  const server = createServer(createClient({ url: "http://127.0.0.1:5184", fetch, ...options }), { version: "9.9.9" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

const parse = (/** @type {any} */ result) => JSON.parse(result.content[0].text);

test("命令ごとの tool と、まとめて送る tool が並ぶ", async () => {
  const client = await connect(stubFetch(() => Response.json({})).fetch);
  const { tools } = await client.listTools();
  const names = tools.map((tool) => tool.name);
  assert.deepEqual(names.slice(0, 4), ["list_diagrams", "get_diagram", "create_diagram", "edit_diagram"]);
  assert.deepEqual(names.slice(4), COMMANDS.map((command) => command.type));
  for (const tool of tools) {
    assert.ok(tool.description, `${tool.name} に説明がある`);
    if (tool.name !== "list_diagrams" && tool.name !== "create_diagram") {
      assert.ok(/** @type {string[]} */ (tool.inputSchema.required).includes("diagramId"), `${tool.name} は diagramId が必須`);
    }
  }
  assert.equal(client.getServerVersion()?.version, "9.9.9");
  assert.match(client.getInstructions() ?? "", /edit_diagram/);
});

test("命令ごとの tool は、命令 1 つを commands に包んで送る", async () => {
  const { fetch, calls } = stubFetch(() => Response.json({ version: 3, updatedAt: "x", results: [{ blockId: "b2", fromOutcomeId: "o1" }] }));
  const client = await connect(fetch);
  const result = await client.callTool({ name: "add_block", arguments: { diagramId: "d 1", afterBlockId: "b1", name: "提出", actor: "営業担当者" } });
  assert.deepEqual(parse(result), { version: 3, blockId: "b2", fromOutcomeId: "o1" });
  assert.equal(calls[0]?.url, "http://127.0.0.1:5184/api/diagrams/d%201/commands");
  assert.equal(calls[0]?.init.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), {
    commands: [{ type: "add_block", afterBlockId: "b1", name: "提出", actor: "営業担当者" }],
  });
});

test("edit_diagram は、as と $名前 を含む命令をそのまま送る", async () => {
  const { fetch, calls } = stubFetch(() => Response.json({ version: 2, updatedAt: "x", results: [{ outcomeId: "o1" }, { blockId: "b2" }] }));
  const client = await connect(fetch);
  const commands = [
    { type: "add_outcome", blockId: "b1", text: "見積書", as: "quote" },
    { type: "add_block", fromOutcomeId: "$quote", name: "契約する" },
  ];
  const result = await client.callTool({ name: "edit_diagram", arguments: { diagramId: "d1", commands } });
  assert.equal(parse(result).version, 2);
  assert.deepEqual(JSON.parse(String(calls[0]?.init.body)), { commands });
});

test("形の違う引数は、API を呼ぶ前に断る", async () => {
  const { fetch, calls } = stubFetch(() => Response.json({}));
  const client = await connect(fetch);
  const bad = await client.callTool({ name: "edit_diagram", arguments: { diagramId: "d1", commands: [{ type: "explode" }] } });
  assert.equal(bad.isError, true);
  const noId = await client.callTool({ name: "update_block", arguments: { blockId: "b1" } });
  assert.equal(noId.isError, true);
  assert.equal(calls.length, 0);
});

test("API の失敗は、理由を付けた tool の失敗として返す", async () => {
  const { fetch } = stubFetch(() => Response.json({ error: "block-not-found", message: "命令 1 (update_block): block x がありません" }, { status: 400 }));
  const client = await connect(fetch);
  const result = await client.callTool({ name: "update_block", arguments: { diagramId: "d1", blockId: "x", name: "y" } });
  assert.equal(result.isError, true);
  assert.match(/** @type {any} */ (result).content[0].text, /block-not-found.*命令 1/);
});

test("get_diagram と list_diagrams は、画面の URL を添える", async () => {
  const { fetch } = stubFetch((url) => {
    if (url.endsWith("/api/me")) return Response.json({ email: "editor@example.com", canEdit: true });
    if (url.endsWith("/api/diagrams")) return Response.json([{ id: "d1", name: "請求書発行", version: 2, updatedAt: "x" }]);
    return Response.json({ outline: { id: "d1", name: "請求書発行", actors: [], blocks: [{ id: "b1" }], findings: [] }, version: 2 });
  });
  const client = await connect(fetch);
  const list = parse(await client.callTool({ name: "list_diagrams", arguments: {} }));
  assert.equal(list.canEdit, true);
  assert.equal(list.diagrams[0].url, "http://127.0.0.1:5184/#/d/d1");
  const diagram = parse(await client.callTool({ name: "get_diagram", arguments: { diagramId: "d1" } }));
  assert.deepEqual(diagram.blocks, [{ id: "b1" }]);
  assert.equal(diagram.version, 2);
});

test("service token は header で送り、login 画面への転送は失敗として伝える", async () => {
  const { fetch, calls } = stubFetch(() => new Response(null, { status: 302, headers: { Location: "https://example.cloudflareaccess.com/" } }));
  const client = createClient({ url: "https://flow.example.com/", clientId: "id.access", clientSecret: "secret", fetch });
  await assert.rejects(client.me(), /Cloudflare Access の login 画面/);
  const headers = /** @type {Record<string, string>} */ (calls[0]?.init.headers);
  assert.equal(headers["CF-Access-Client-Id"], "id.access");
  assert.equal(headers["CF-Access-Client-Secret"], "secret");
  assert.equal(calls[0]?.init.redirect, "manual");
  assert.equal(calls[0]?.url, "https://flow.example.com/api/me");
});

test("設定の誤りは、起動の時点で断る", () => {
  assert.throws(() => createClient({ url: "ftp://example.com" }), /http か https/);
  assert.throws(() => createClient({ url: "https://example.com", clientId: "id" }), /両方/);
  assert.throws(() => createClient({ url: "http://example.com", clientId: "id", clientSecret: "s" }), /https の URL/);
  assert.doesNotThrow(() => createClient({ url: "http://localhost:5184", clientId: "id", clientSecret: "s" }));
});
