/** blocess の図を読み書きする MCP server。tool は、渡された client 経由で blocess の HTTP API を呼ぶ。 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ApiError } from "./client.js";
import { COMMANDS, commandSchema } from "./commands.js";

export { createClient, ApiError } from "./client.js";

const INSTRUCTIONS = `blocess は、業務フローを「ブロック」のつながりとして描くツールです。

- ブロックは 1 つの作業で、「いつ (triggers)・誰が (actor)・何を (what)・成果 (outcomes)」を持ちます。
- あるブロックの成果が、次のブロックの「いつ」になります。このつながりが図の矢印です。
- ブロックは入れ子にできます。子を持つ親ブロックは名前だけを持ち、中身は子が持ちます (大きな業務を手順に分ける)。
- 登場人物 (actor) は個人名ではなく、役割 (例: 経理チーム、取引先) で書きます。

使い方:
1. list_diagrams で図を探すか、create_diagram で作ります。新しい図には、空のブロックが 1 つあります。
2. get_diagram で図を読みます。編集に使う ID はすべてここに出ます。findings は、入力の抜けやボトルネックの候補です。
3. 編集は、まとまった変更なら edit_diagram (複数の命令を 1 回で、全部成功か全部失敗)、1 つだけなら命令ごとの tool を使います。
   edit_diagram では、作る命令に "as": "名前" を付けると、あとの命令の ID の欄に "$名前" と書けます。
4. 編集は、図を開いている画面に数秒で反映されます。`;

/** @param {unknown} value */
const text = (value) => ({ content: [{ type: /** @type {const} */ ("text"), text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });

/**
 * API の失敗を、Agent が読める tool の失敗として返す。
 * @template {unknown[]} A
 * @param {(...args: A) => Promise<unknown>} run
 */
const guarded =
  (run) =>
  /** @param {A} args */
  async (...args) => {
    try {
      return text(await run(...args));
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      return { ...text(`失敗しました (${error.code}): ${error.message}`), isError: true };
    }
  };

const diagramId = z.string().min(1).describe("図の ID (list_diagrams か create_diagram で分かる)");

/**
 * @param {import("./client.js").Client} client
 * @param {{ version?: string }} [options]
 */
export function createServer(client, options = {}) {
  const server = new McpServer({ name: "blocess", version: options.version ?? "0.0.0" }, { instructions: INSTRUCTIONS });

  server.registerTool(
    "list_diagrams",
    {
      title: "図の一覧",
      description: "保存されている図の一覧 (ID、名前、更新日時) を返す。接続している利用者が編集できるかも返す。",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    guarded(async () => {
      const [me, diagrams] = await Promise.all([client.me(), client.list()]);
      return {
        server: client.origin,
        canEdit: me.canEdit,
        diagrams: diagrams.map((/** @type {{ id: string }} */ diagram) => ({ ...diagram, url: client.viewUrl(diagram.id) })),
      };
    }),
  );

  server.registerTool(
    "get_diagram",
    {
      title: "図を読む",
      description:
        "図の内容を返す。blocks は入れ子の木で、未入力の欄は省かれる。triggers の waitsFor は、待っている成果とその持ち主のブロック。" +
        "findings は、入力の抜け (担当者なし、行き止まりの成果など) とボトルネックの候補。",
      inputSchema: { diagramId },
      annotations: { readOnlyHint: true },
    },
    guarded(async ({ diagramId: id }) => {
      const { outline, version } = await client.outline(id);
      return { ...outline, version, url: client.viewUrl(id) };
    }),
  );

  server.registerTool(
    "create_diagram",
    {
      title: "図を作る",
      description: "新しい図を作る。空のブロックが 1 つある状態で始まるので、まずそのブロックを update_block で埋める。",
      inputSchema: { name: z.string().describe("図の名前") },
    },
    guarded(async ({ name }) => {
      const { diagram, version } = await client.create(name);
      return { id: diagram.id, name: diagram.name, firstBlockId: diagram.rootIds[0], version, url: client.viewUrl(diagram.id) };
    }),
  );

  server.registerTool(
    "edit_diagram",
    {
      title: "図をまとめて編集する",
      description:
        "編集の命令を上から順に当てる。1 つでも失敗したら全体が失敗し、図は変わらない。" +
        '作る命令に "as": "名前" を付けると、あとの命令の ID の欄に "$名前" と書いて、作った ID を使える。' +
        "結果の results は、命令と同じ順で、作ったものの ID が入る。",
      inputSchema: { diagramId, commands: z.array(commandSchema).min(1).max(200) },
    },
    guarded(({ diagramId: id, commands }) => client.commands(id, commands)),
  );

  for (const command of COMMANDS) {
    server.registerTool(
      command.type,
      {
        title: command.title,
        description: command.description,
        inputSchema: { diagramId, ...command.shape },
        ...(command.destructive ? { annotations: { destructiveHint: true } } : {}),
      },
      guarded(async ({ diagramId: id, ...fields }) => {
        const { version, results } = await client.commands(/** @type {string} */ (id), [{ type: command.type, ...fields }]);
        return { version, ...results[0] };
      }),
    );
  }

  return server;
}
