/**
 * 編集の命令の一覧。@blocess/core の applyCommands が受け付ける形と同じ。
 * 命令 1 つが MCP の tool 1 つになり、edit_diagram はこれらをまとめて送る。
 */
import { z } from "zod";

const id = (/** @type {string} */ what) => z.string().min(1).describe(what);
const blockId = id("ブロックの ID");
const duration = z
  .object({ value: z.number().min(0), unit: z.enum(["minute", "hour", "day", "week", "month"]) })
  .nullable()
  .optional();

/** ブロックの中身。add_block と update_block で共通。 */
const blockFields = {
  name: z.string().optional().describe("ブロックの名前 (短い見出し)"),
  what: z.string().optional().describe("何を: 行う作業の内容"),
  actor: z
    .string()
    .optional()
    .describe("誰が: 登場人物の名前。未登録の名前なら社内の登場人物として登録する。空文字で未設定に戻す。個人名ではなく役割で書く"),
  actorId: z.string().nullable().optional().describe("誰が: 登場人物の ID (actor の代わり)。null で未設定に戻す"),
  duration: duration.describe("所要時間 (作業そのものにかかる時間)。null で未入力に戻す"),
  waitTime: duration.describe("待ち時間 (着手までに待つ時間)。null で未入力に戻す"),
  cost: z.number().min(0).nullable().optional().describe("費用 (円)。null で未入力に戻す"),
  issue: z.string().optional().describe("課題メモ"),
  note: z.string().optional().describe("補足"),
};

const actorKind = z.enum(["internal", "external", "system"]).describe("internal: 社内 / external: 社外 / system: システム");
const actorIcon = z
  .union([
    z.object({ type: z.literal("emoji"), value: z.string() }),
    z.object({ type: z.literal("symbol"), name: z.string().describe("Material Symbols のアイコン名 (例: support_agent)") }),
  ])
  .nullable()
  .optional()
  .describe("アイコン。null で自動の模様に戻す");

const recipient = {
  recipient: z.string().optional().describe("渡し先の登場人物の名前。未登録なら登録する。空文字で渡し先なしに戻す"),
  recipientActorId: z.string().nullable().optional().describe("渡し先の登場人物の ID (recipient の代わり)。null で渡し先なしに戻す"),
};

/**
 * @typedef {object} CommandSpec
 * @property {string} type
 * @property {string} title
 * @property {string} description
 * @property {Record<string, import("zod").ZodType>} shape
 * @property {string} [creates] 作るものの ID が入る結果の欄 (as で名前を付けられる)
 * @property {boolean} [destructive]
 */

/** @type {CommandSpec[]} */
export const COMMANDS = [
  {
    type: "rename_diagram",
    title: "図の名前を変える",
    description: "図の名前を変える。",
    shape: { name: z.string() },
  },
  {
    type: "add_actor",
    title: "登場人物を足す",
    description: "登場人物 (役割) を登録する。ブロックの actor に名前を書くだけでも登録されるので、社外・システムの登場人物や、アイコンを付けたいときに使う。",
    shape: { name: z.string().min(1), kind: actorKind.optional(), icon: actorIcon },
    creates: "actorId",
  },
  {
    type: "update_actor",
    title: "登場人物を変える",
    description: "登場人物の名前・種別・アイコンを変える。",
    shape: { actorId: id("登場人物の ID"), name: z.string().min(1).optional(), kind: actorKind.optional(), icon: actorIcon },
  },
  {
    type: "remove_actor",
    title: "登場人物を消す",
    description: "登場人物を消す。その人が担当していたブロックと、渡し先にしていた成果は未設定になる。",
    shape: { actorId: id("登場人物の ID") },
    destructive: true,
  },
  {
    type: "move_actor",
    title: "登場人物を並び替える",
    description: "登場人物の並び順 (レーン表示の行の順) を変える。",
    shape: { actorId: id("登場人物の ID"), toIndex: z.number().int().min(0).describe("移動先の位置 (0 が先頭)") },
  },
  {
    type: "add_block",
    title: "次のブロックを足す",
    description:
      "ある成果のあとに行うブロックを足す。新しいブロックの「いつ」は、その成果になる。" +
      "fromOutcomeId (既存の成果) か afterBlockId (ブロック。成果を 1 行新しく作ってつなぐ) のどちらか一方を指定する。" +
      "名前・誰が・何をも同時に書ける。",
    shape: {
      fromOutcomeId: z.string().optional().describe("つなぐ元の成果の ID"),
      afterBlockId: z.string().optional().describe("つなぐ元のブロックの ID。このブロックに成果を 1 行足してからつなぐ"),
      outcomeText: z.string().optional().describe("afterBlockId で新しく作る成果の文 (例: 見積書を送る)"),
      placeAfterBlockId: z
        .string()
        .optional()
        .describe("新しいブロックを置く位置 (このブロックの直後、同じ階層)。省くと、つなぐ元のブロックの直後。親ブロックの外に続きを作るときは、親の ID を渡す"),
      ...blockFields,
    },
    creates: "blockId",
  },
  {
    type: "update_block",
    title: "ブロックを変える",
    description: "ブロックの名前・誰が・何を・時間・費用・メモを変える。書いた欄だけが変わる。子を持つ親ブロックで変えられるのは name だけ。",
    shape: { blockId, ...blockFields },
  },
  {
    type: "remove_block",
    title: "ブロックを消す",
    description: "ブロックを子孫ごと消す。消えた成果を待っていた「いつ」は未設定として残る。図の最後の 1 ブロックは消せない。",
    shape: { blockId },
    destructive: true,
  },
  {
    type: "decompose_block",
    title: "ブロックを分解する",
    description: "末端のブロックを親にし、いまの内容を最初の子に移す。続けて add_block で子を足すと、1 つの業務を手順に分けられる。",
    shape: { blockId },
    creates: "childBlockId",
  },
  {
    type: "group_blocks",
    title: "ブロックをまとめる",
    description: "同じ階層のブロックを、新しい親ブロックで包む。",
    shape: { blockIds: z.array(z.string()).min(1).describe("まとめるブロックの ID (同じ階層のもの)"), name: z.string().optional().describe("親ブロックの名前") },
    creates: "parentBlockId",
  },
  {
    type: "ungroup_block",
    title: "まとめを解く",
    description: "親ブロックだけを消し、子を 1 段上に出す。",
    shape: { blockId: id("親ブロックの ID") },
  },
  {
    type: "add_trigger",
    title: "「いつ」を足す",
    description:
      "ブロックが始まるきっかけを足す。schedule は定期・時刻 (例: 月に一度)、external は外部の出来事 (例: 問い合わせが来たら)。" +
      "ほかのブロックの成果をきっかけにするときは、これではなく connect か add_block を使う。",
    shape: { blockId, kind: z.enum(["schedule", "external"]), text: z.string().optional() },
    creates: "triggerId",
  },
  {
    type: "update_trigger",
    title: "「いつ」を変える",
    description: "「いつ」の文や種類を変える。成果を待つ「いつ」には、condition (例: 追加から6ヶ月後) を付けられる。",
    shape: {
      blockId,
      triggerId: id("「いつ」の ID"),
      kind: z.enum(["schedule", "external"]).optional(),
      text: z.string().optional(),
      condition: z.string().optional().describe("成果を待つ「いつ」に付ける条件や時間差"),
    },
  },
  {
    type: "remove_trigger",
    title: "「いつ」を消す",
    description: "「いつ」を消す。成果を待つ「いつ」を消すと、そのつながりも消える。",
    shape: { blockId, triggerId: id("「いつ」の ID") },
    destructive: true,
  },
  {
    type: "add_outcome",
    title: "成果を足す",
    description: "ブロックの成果 (作業の結果として出るもの) を足す。成果は、次のブロックの「いつ」になる。",
    shape: { blockId, text: z.string().optional(), ...recipient },
    creates: "outcomeId",
  },
  {
    type: "update_outcome",
    title: "成果を変える",
    description: "成果の文や渡し先を変える。",
    shape: { outcomeId: id("成果の ID"), text: z.string().optional(), ...recipient },
  },
  {
    type: "remove_outcome",
    title: "成果を消す",
    description: "成果を消す。この成果を待っていた「いつ」は未設定として残る。",
    shape: { outcomeId: id("成果の ID") },
    destructive: true,
  },
  {
    type: "connect",
    title: "成果をブロックにつなぐ",
    description: "既存の成果を、既存のブロックの「いつ」にする (差し戻しや合流に使う)。",
    shape: { outcomeId: id("成果の ID"), targetBlockId: id("成果を待つ側のブロックの ID") },
    creates: "triggerId",
  },
  {
    type: "disconnect",
    title: "つながりを外す",
    description: "成果とブロックのつながりを外す。",
    shape: { blockId: id("成果を待っている側のブロックの ID"), triggerId: id("「いつ」の ID"), outcomeId: id("成果の ID") },
    destructive: true,
  },
  {
    type: "bundle_triggers",
    title: "「いつ」を束ねる",
    description: "成果を待つ「いつ」を 2 つ以上束ねて「すべてそろったら」にする (束ねなければ「どれか 1 つが起きたら」)。",
    shape: { blockId, triggerIds: z.array(z.string()).min(2) },
  },
  {
    type: "unbundle_trigger",
    title: "束ねを解く",
    description: "束ねた「いつ」を、成果ごとの「いつ」に戻す。",
    shape: { blockId, triggerId: id("束ねた「いつ」の ID") },
  },
  {
    type: "add_resource",
    title: "資料を足す",
    description: "ブロックに、参照する資料 (名前と URL) を足す。",
    shape: { blockId, name: z.string(), url: z.string().optional() },
    creates: "resourceId",
  },
  {
    type: "update_resource",
    title: "資料を変える",
    description: "資料の名前や URL を変える。",
    shape: { blockId, resourceId: id("資料の ID"), name: z.string().optional(), url: z.string().optional() },
  },
  {
    type: "remove_resource",
    title: "資料を消す",
    description: "資料を消す。",
    shape: { blockId, resourceId: id("資料の ID") },
    destructive: true,
  },
];

/** edit_diagram に渡す命令 1 つの形 */
export const commandSchema = z.discriminatedUnion(
  "type",
  /** @type {[import("zod").ZodObject, ...import("zod").ZodObject[]]} */ (
    COMMANDS.map((command) =>
      z
        .object({
          type: z.literal(command.type),
          ...command.shape,
          ...(command.creates
            ? { as: z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]*$/).optional().describe(`作った ${command.creates} に付ける名前。あとの命令の ID の欄に "$名前" と書くと使える`) }
            : {}),
        })
        .describe(command.description),
    )
  ),
);
