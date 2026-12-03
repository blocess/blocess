/**
 * JSON で書ける編集の命令 (command)。画面以外 (API、AI Agent) から図を変えるための入口。
 * 中身は operations.ts の操作を呼ぶだけなので、画面と同じ検査を通る。
 *
 * - 命令は上から順に当てる。どれか 1 つでも失敗したら、全体を失敗にして図は変えない。
 * - 何かを作る命令には `as` で名前を付けられ、あとの命令の ID の欄に `$名前` と書くと、作った ID に置き換わる。
 */
import { CoreError } from "./errors.ts";
import {
  addActor,
  addNextBlock,
  addOutcome,
  addResource,
  addTrigger,
  bundleTriggers,
  connect,
  decompose,
  disconnect,
  group,
  moveActor,
  removeActor,
  removeBlock,
  removeOutcome,
  removeResource,
  removeTrigger,
  renameDiagram,
  ungroup,
  unbundleTrigger,
  updateActor,
  updateBlock,
  updateOutcome,
  updateResource,
  updateTrigger,
  type BlockPatch,
} from "./operations.ts";
import type { ActorIcon, ActorKind, Diagram, Duration, Id, IdGenerator, TimeUnit } from "./types.ts";

export const COMMAND_TYPES = [
  "rename_diagram",
  "add_actor",
  "update_actor",
  "remove_actor",
  "move_actor",
  "add_block",
  "update_block",
  "remove_block",
  "decompose_block",
  "group_blocks",
  "ungroup_block",
  "add_trigger",
  "update_trigger",
  "remove_trigger",
  "add_outcome",
  "update_outcome",
  "remove_outcome",
  "connect",
  "disconnect",
  "bundle_triggers",
  "unbundle_trigger",
  "add_resource",
  "update_resource",
  "remove_resource",
] as const;
export type CommandType = (typeof COMMAND_TYPES)[number];

/** 命令 1 つの結果。作ったものの ID が入る (何も作らない命令は空)。 */
export type CommandResult = Record<string, Id>;

export interface CommandsResult {
  diagram: Diagram;
  results: CommandResult[];
}

/** 1 回に受け付ける命令の数の上限 */
export const MAX_COMMANDS = 200;

const ACTOR_KINDS: readonly ActorKind[] = ["internal", "external", "system"];
const TIME_UNITS: readonly TimeUnit[] = ["minute", "hour", "day", "week", "month"];
const REF_NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

const invalid = (message: string): CoreError => new CoreError("invalid-value", message);

/** 命令 1 つの欄を、型を確かめながら読む。 */
class Reader {
  constructor(
    private readonly command: Record<string, unknown>,
    private readonly refs: ReadonlyMap<string, Id>,
    private readonly label: string,
  ) {}

  has(key: string): boolean {
    return this.command[key] !== undefined;
  }

  string(key: string): string {
    const value = this.command[key];
    if (typeof value !== "string") throw invalid(`${this.label}: ${key} は文字列で指定してください`);
    return value;
  }

  optionalString(key: string): string | undefined {
    return this.has(key) ? this.string(key) : undefined;
  }

  /** ID。`$名前` は、前の命令が作った ID に置き換える。 */
  id(key: string): Id {
    return this.resolve(this.string(key), key);
  }

  optionalId(key: string): Id | undefined {
    return this.has(key) ? this.id(key) : undefined;
  }

  /** null を「なし」として受け付ける ID */
  nullableId(key: string): Id | null | undefined {
    if (!this.has(key)) return undefined;
    return this.command[key] === null ? null : this.id(key);
  }

  ids(key: string): Id[] {
    const value = this.command[key];
    if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
      throw invalid(`${this.label}: ${key} は ID の配列で指定してください`);
    }
    return (value as string[]).map((entry) => this.resolve(entry, key));
  }

  integer(key: string): number {
    const value = this.command[key];
    if (typeof value !== "number" || !Number.isInteger(value)) {
      throw invalid(`${this.label}: ${key} は整数で指定してください`);
    }
    return value;
  }

  oneOf<T extends string>(key: string, choices: readonly T[]): T {
    const value = this.command[key];
    if (typeof value !== "string" || !choices.includes(value as T)) {
      throw invalid(`${this.label}: ${key} は ${choices.join(" / ")} のどれかで指定してください`);
    }
    return value as T;
  }

  optionalOneOf<T extends string>(key: string, choices: readonly T[]): T | undefined {
    return this.has(key) ? this.oneOf(key, choices) : undefined;
  }

  /** 所要時間など。null は「未入力に戻す」。 */
  duration(key: string): Duration | null | undefined {
    if (!this.has(key)) return undefined;
    const value = this.command[key];
    if (value === null) return null;
    if (typeof value !== "object" || Array.isArray(value)) {
      throw invalid(`${this.label}: ${key} は { value, unit } で指定してください`);
    }
    const { value: amount, unit } = value as Record<string, unknown>;
    if (typeof amount !== "number" || typeof unit !== "string" || !TIME_UNITS.includes(unit as TimeUnit)) {
      throw invalid(`${this.label}: ${key} は { value: 数値, unit: ${TIME_UNITS.join(" / ")} } で指定してください`);
    }
    return { value: amount, unit: unit as TimeUnit };
  }

  nullableNumber(key: string): number | null | undefined {
    if (!this.has(key)) return undefined;
    const value = this.command[key];
    if (value === null) return null;
    if (typeof value !== "number") throw invalid(`${this.label}: ${key} は数値で指定してください`);
    return value;
  }

  /** 登場人物のアイコン。中身の検査は operations.ts に任せる。 */
  icon(key: string): ActorIcon | null | undefined {
    if (!this.has(key)) return undefined;
    const value = this.command[key];
    if (value === null) return null;
    if (typeof value !== "object" || Array.isArray(value)) {
      throw invalid(`${this.label}: ${key} は { type, ... } で指定してください`);
    }
    return value as ActorIcon;
  }

  /** `as` に書かれた名前 */
  alias(): string | undefined {
    const name = this.optionalString("as");
    if (name !== undefined && !REF_NAME.test(name)) {
      throw invalid(`${this.label}: as は英数字と _ - で指定してください (先頭は英字か _)`);
    }
    return name;
  }

  private resolve(value: string, key: string): Id {
    if (!value.startsWith("$")) return value;
    const id = this.refs.get(value.slice(1));
    if (id === undefined) {
      throw invalid(`${this.label}: ${key} の ${value} は、これより前の命令の as にありません`);
    }
    return id;
  }
}

/** 値が undefined の欄を落とす (exactOptionalPropertyTypes のため)。 */
function defined<T extends object>(value: { [K in keyof T]: T[K] | undefined }): T {
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) if (entry !== undefined) result[key] = entry;
  return result as T;
}

/** 名前から登場人物を探す。無ければ社内の登場人物として登録する (画面で名前を入力したときと同じ)。 */
function actorByName(diagram: Diagram, ids: IdGenerator, rawName: string): { diagram: Diagram; actorId: Id | null } {
  const name = rawName.trim();
  if (name === "") return { diagram, actorId: null };
  const existing = Object.values(diagram.actors).find((actor) => actor.name === name);
  if (existing) return { diagram, actorId: existing.id };
  return addActor(diagram, ids, { name, kind: "internal" });
}

/**
 * 「誰が」の指定を読む。actor は名前、actorId は ID。両方は書けない。
 * 返り値の actorId が undefined なら、指定なし。
 */
function readActor(
  diagram: Diagram,
  ids: IdGenerator,
  r: Reader,
  nameKey: string,
  idKey: string,
  label: string,
): { diagram: Diagram; actorId: Id | null | undefined } {
  if (r.has(nameKey) && r.has(idKey)) throw invalid(`${label}: ${nameKey} と ${idKey} は、どちらか一方だけを指定してください`);
  if (r.has(nameKey)) return actorByName(diagram, ids, r.string(nameKey));
  return { diagram, actorId: r.nullableId(idKey) };
}

function readBlockPatch(diagram: Diagram, ids: IdGenerator, r: Reader, label: string): { diagram: Diagram; patch: BlockPatch } {
  const actor = readActor(diagram, ids, r, "actor", "actorId", label);
  const patch = defined<BlockPatch>({
    name: r.optionalString("name"),
    what: r.optionalString("what"),
    actorId: actor.actorId,
    duration: r.duration("duration"),
    waitTime: r.duration("waitTime"),
    cost: r.nullableNumber("cost"),
    issue: r.optionalString("issue"),
    note: r.optionalString("note"),
  });
  return { diagram: actor.diagram, patch };
}

function applyOne(
  diagram: Diagram,
  ids: IdGenerator,
  r: Reader,
  type: CommandType,
  label: string,
): { diagram: Diagram; result: CommandResult } {
  const done = (next: Diagram, result: CommandResult = {}) => ({ diagram: next, result });
  switch (type) {
    case "rename_diagram":
      return done(renameDiagram(diagram, r.string("name")));

    case "add_actor": {
      const added = addActor(
        diagram,
        ids,
        defined<{ name: string; kind: ActorKind; icon?: ActorIcon | null }>({
          name: r.string("name"),
          kind: r.optionalOneOf("kind", ACTOR_KINDS) ?? "internal",
          icon: r.icon("icon"),
        }),
      );
      return done(added.diagram, { actorId: added.actorId });
    }
    case "update_actor":
      return done(
        updateActor(
          diagram,
          r.id("actorId"),
          defined<{ name?: string; kind?: ActorKind; icon?: ActorIcon | null }>({
            name: r.optionalString("name"),
            kind: r.optionalOneOf("kind", ACTOR_KINDS),
            icon: r.icon("icon"),
          }),
        ),
      );
    case "remove_actor":
      return done(removeActor(diagram, r.id("actorId")));
    case "move_actor":
      return done(moveActor(diagram, r.id("actorId"), r.integer("toIndex")));

    case "add_block": {
      const fromOutcomeId = r.optionalId("fromOutcomeId");
      const afterBlockId = r.optionalId("afterBlockId");
      if ((fromOutcomeId === undefined) === (afterBlockId === undefined)) {
        throw invalid(`${label}: fromOutcomeId と afterBlockId は、どちらか一方だけを指定してください`);
      }
      const placeAfterBlockId = r.optionalId("placeAfterBlockId");
      const added = addNextBlock(
        diagram,
        ids,
        fromOutcomeId !== undefined ? { outcomeId: fromOutcomeId } : { blockId: afterBlockId as Id },
        placeAfterBlockId !== undefined ? { after: placeAfterBlockId } : {},
      );
      // outcomeText: つなぐ元の成果の文 (afterBlockId で成果を新しく作ったときだけ書ける)
      const outcomeText = r.optionalString("outcomeText");
      if (outcomeText !== undefined && fromOutcomeId !== undefined) {
        throw invalid(`${label}: outcomeText は afterBlockId と一緒に指定してください (既存の成果の文は update_outcome で変えます)`);
      }
      const named = outcomeText === undefined ? added.diagram : updateOutcome(added.diagram, added.outcomeId, { text: outcomeText });
      const { diagram: withActor, patch } = readBlockPatch(named, ids, r, label);
      const next = Object.keys(patch).length === 0 ? withActor : updateBlock(withActor, added.blockId, patch);
      const triggerId = next.blocks[added.blockId]?.triggers[0]?.id as Id;
      return done(next, { blockId: added.blockId, fromOutcomeId: added.outcomeId, triggerId });
    }
    case "update_block": {
      const blockId = r.id("blockId");
      const { diagram: withActor, patch } = readBlockPatch(diagram, ids, r, label);
      return done(updateBlock(withActor, blockId, patch));
    }
    case "remove_block":
      return done(removeBlock(diagram, r.id("blockId")));
    case "decompose_block": {
      const result = decompose(diagram, ids, r.id("blockId"));
      return done(result.diagram, { childBlockId: result.childId });
    }
    case "group_blocks": {
      const result = group(diagram, ids, r.ids("blockIds"), r.optionalString("name") ?? "");
      return done(result.diagram, { parentBlockId: result.parentId });
    }
    case "ungroup_block":
      return done(ungroup(diagram, r.id("blockId")));

    case "add_trigger": {
      const added = addTrigger(
        diagram,
        ids,
        r.id("blockId"),
        defined<{ kind: "schedule" | "external"; text?: string }>({
          kind: r.oneOf("kind", ["schedule", "external"] as const),
          text: r.optionalString("text"),
        }),
      );
      return done(added.diagram, { triggerId: added.triggerId });
    }
    case "update_trigger":
      return done(
        updateTrigger(
          diagram,
          r.id("blockId"),
          r.id("triggerId"),
          defined<{ kind?: "schedule" | "external"; text?: string; condition?: string }>({
            kind: r.optionalOneOf("kind", ["schedule", "external"] as const),
            text: r.optionalString("text"),
            condition: r.optionalString("condition"),
          }),
        ),
      );
    case "remove_trigger":
      return done(removeTrigger(diagram, r.id("blockId"), r.id("triggerId")));

    case "add_outcome": {
      const blockId = r.id("blockId");
      const recipient = readActor(diagram, ids, r, "recipient", "recipientActorId", label);
      const added = addOutcome(
        recipient.diagram,
        ids,
        blockId,
        defined<{ text?: string; recipientActorId?: Id | null }>({
          text: r.optionalString("text"),
          recipientActorId: recipient.actorId,
        }),
      );
      return done(added.diagram, { outcomeId: added.outcomeId });
    }
    case "update_outcome": {
      const outcomeId = r.id("outcomeId");
      const recipient = readActor(diagram, ids, r, "recipient", "recipientActorId", label);
      return done(
        updateOutcome(
          recipient.diagram,
          outcomeId,
          defined<{ text?: string; recipientActorId?: Id | null }>({
            text: r.optionalString("text"),
            recipientActorId: recipient.actorId,
          }),
        ),
      );
    }
    case "remove_outcome":
      return done(removeOutcome(diagram, r.id("outcomeId")));

    case "connect": {
      const result = connect(diagram, ids, r.id("outcomeId"), r.id("targetBlockId"));
      return done(result.diagram, { triggerId: result.triggerId });
    }
    case "disconnect":
      return done(disconnect(diagram, r.id("blockId"), r.id("triggerId"), r.id("outcomeId")));
    case "bundle_triggers":
      return done(bundleTriggers(diagram, r.id("blockId"), r.ids("triggerIds")));
    case "unbundle_trigger":
      return done(unbundleTrigger(diagram, ids, r.id("blockId"), r.id("triggerId")));

    case "add_resource": {
      const added = addResource(
        diagram,
        ids,
        r.id("blockId"),
        defined<{ name: string; url?: string }>({ name: r.string("name"), url: r.optionalString("url") }),
      );
      return done(added.diagram, { resourceId: added.resourceId });
    }
    case "update_resource":
      return done(
        updateResource(
          diagram,
          r.id("blockId"),
          r.id("resourceId"),
          defined<{ name?: string; url?: string }>({ name: r.optionalString("name"), url: r.optionalString("url") }),
        ),
      );
    case "remove_resource":
      return done(removeResource(diagram, r.id("blockId"), r.id("resourceId")));
  }
}

/** 命令を上から順に当てる。失敗したら CoreError を投げ、渡した図は変えない。 */
export function applyCommands(diagram: Diagram, ids: IdGenerator, commands: unknown): CommandsResult {
  if (!Array.isArray(commands) || commands.length === 0) throw invalid("commands は 1 つ以上の命令の配列で指定してください");
  if (commands.length > MAX_COMMANDS) throw invalid(`命令は 1 回に ${MAX_COMMANDS} 個までです`);
  const refs = new Map<string, Id>();
  const results: CommandResult[] = [];
  let current = diagram;
  commands.forEach((command: unknown, index) => {
    const position = `命令 ${index + 1}`;
    if (typeof command !== "object" || command === null || Array.isArray(command)) {
      throw invalid(`${position}: object で指定してください`);
    }
    const record = command as Record<string, unknown>;
    const type = record.type;
    if (typeof type !== "string" || !COMMAND_TYPES.includes(type as CommandType)) {
      throw invalid(`${position}: type は ${COMMAND_TYPES.join(" / ")} のどれかで指定してください`);
    }
    const label = `${position} (${type})`;
    const reader = new Reader(record, refs, label);
    const alias = reader.alias();
    let applied: ReturnType<typeof applyOne>;
    try {
      applied = applyOne(current, ids, reader, type as CommandType, label);
    } catch (error) {
      // どの命令で失敗したかが分かるようにする
      if (error instanceof CoreError && !error.message.startsWith(position)) {
        throw new CoreError(error.code, `${label}: ${error.message}`);
      }
      throw error;
    }
    const { result } = applied;
    current = applied.diagram;
    if (alias !== undefined) {
      const created = Object.values(result)[0];
      if (created === undefined) throw invalid(`${label}: 何も作らない命令には as を付けられません`);
      refs.set(alias, created);
    }
    results.push(result);
  });
  return { diagram: current, results };
}
