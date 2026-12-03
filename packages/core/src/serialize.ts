/** JSON の読み書き。読み込み時に形と構造の両方を検査する。 */
import { isValidActorIcon } from "./actor-style.ts";
import { CoreError } from "./errors.ts";
import { FORMAT_VERSION, type ActorIcon, type Diagram } from "./types.ts";
import { validateDiagram } from "./validate.ts";

export function serializeDiagram(diagram: Diagram): string {
  return JSON.stringify(diagram, null, 2);
}

type Check = (value: unknown, path: string) => void;

function fail(path: string, expected: string): never {
  throw new CoreError("invalid-format", `${path} は ${expected} である必要があります`);
}

const str: Check = (v, p) => {
  if (typeof v !== "string") fail(p, "文字列");
};
const strOrNull: Check = (v, p) => {
  if (v !== null) str(v, p);
};
const numOrNull: Check = (v, p) => {
  if (v !== null && !(typeof v === "number" && Number.isFinite(v) && v >= 0)) {
    fail(p, "0 以上の数値または null");
  }
};
const oneOf =
  (...values: string[]): Check =>
  (v, p) => {
    if (typeof v !== "string" || !values.includes(v)) fail(p, values.join(" | "));
  };
const arrayOf =
  (item: Check): Check =>
  (v, p) => {
    if (!Array.isArray(v)) fail(p, "配列");
    (v as unknown[]).forEach((element, index) => item(element, `${p}[${index}]`));
  };
const recordOf =
  (item: Check): Check =>
  (v, p) => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) fail(p, "object");
    for (const [key, element] of Object.entries(v as object)) item(element, `${p}.${key}`);
  };
/** 指定した key だけを持つ object。余分な key と不足している key はどちらも誤りとする。 */
const shape =
  (fields: Record<string, Check>): Check =>
  (v, p) => {
    if (typeof v !== "object" || v === null || Array.isArray(v)) fail(p, "object");
    const record = v as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (!(key in fields)) fail(`${p}.${key}`, "定義済みの項目");
    }
    for (const [key, check] of Object.entries(fields)) check(record[key], `${p}.${key}`);
  };

const duration: Check = (v, p) => {
  if (v === null) return;
  shape({
    value: (x, q) => {
      if (x === null) fail(q, "0 以上の数値");
      numOrNull(x, q);
    },
    unit: oneOf("minute", "hour", "day", "week", "month"),
  })(v, p);
};

const actorIcon: Check = (v, p) => {
  if (v === null) return;
  const type = (v as { type?: unknown } | null)?.type;
  if (type === "emoji") shape({ type: oneOf("emoji"), value: str })(v, p);
  else if (type === "symbol") shape({ type: oneOf("symbol"), name: str })(v, p);
  else shape({ type: oneOf("image"), url: str })(v, p);
  // 形だけでなく、操作のときと同じ検査 (画像は data URL のみ、長さの上限など) を通す
  if (!isValidActorIcon(v as ActorIcon)) fail(p, "正しいアイコンの指定");
};

/** 以前の形の登場人物を、いまの形に直す (アイコンが無ければ補い、廃止した色の指定は捨てる)。 */
function withActorDefaults(value: unknown): unknown {
  const actors = (value as { actors?: unknown } | null)?.actors;
  if (typeof actors !== "object" || actors === null || Array.isArray(actors)) return value;
  const next: Record<string, unknown> = {};
  for (const [id, actor] of Object.entries(actors)) {
    if (typeof actor === "object" && actor !== null && !Array.isArray(actor)) {
      const { color: _color, ...rest } = actor as Record<string, unknown>;
      next[id] = { icon: null, ...rest };
    } else {
      next[id] = actor;
    }
  }
  return { ...(value as object), actors: next };
}

const trigger: Check = (v, p) => {
  const kind = (v as { kind?: unknown } | null)?.kind;
  if (kind === "outcome") {
    shape({ id: str, kind: oneOf("outcome"), outcomeIds: arrayOf(str), condition: str })(v, p);
  } else {
    shape({ id: str, kind: oneOf("schedule", "external"), text: str })(v, p);
  }
};

const block = shape({
  id: str,
  parentId: strOrNull,
  childIds: arrayOf(str),
  name: str,
  triggers: arrayOf(trigger),
  actorId: strOrNull,
  what: str,
  outcomes: arrayOf(shape({ id: str, text: str, recipientActorId: strOrNull })),
  duration,
  waitTime: duration,
  cost: numOrNull,
  issue: str,
  resources: arrayOf(shape({ id: str, name: str, url: str })),
  note: str,
});

const diagramShape = shape({
  formatVersion: (v, p) => {
    if (v !== FORMAT_VERSION) fail(p, String(FORMAT_VERSION));
  },
  id: str,
  name: str,
  rootIds: arrayOf(str),
  blocks: recordOf(block),
  actors: recordOf(shape({ id: str, name: str, kind: oneOf("internal", "external", "system"), icon: actorIcon })),
  actorOrder: arrayOf(str),
});

/** JSON の文字列、または解析済みの値から図を読み込む。壊れていれば CoreError を投げる。 */
export function parseDiagram(input: string | unknown): Diagram {
  let value: unknown = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch {
      throw new CoreError("invalid-format", "JSON として読み込めません");
    }
  }
  value = withActorDefaults(value);
  diagramShape(value, "diagram");
  const diagram = value as Diagram;
  const problems = validateDiagram(diagram);
  const first = problems[0];
  if (first) {
    throw new CoreError("invalid-format", `図の構造が壊れています (${problems.length} 件): ${first.message}`);
  }
  return diagram;
}
