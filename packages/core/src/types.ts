export type Id = string;

/** ID の採番。test では連番を渡して結果を固定する。 */
export type IdGenerator = () => Id;

export type ActorKind = "internal" | "external" | "system";

/** 登場人物のアイコン。 */
export type ActorIcon =
  | { type: "emoji"; value: string }
  /** Material Symbols のアイコン名 (例: "support_agent") */
  | { type: "symbol"; name: string }
  /** 画像。図の JSON に埋め込むので、小さくした data URL だけを受け付ける。 */
  | { type: "image"; url: string };

/** 登場人物。個人名ではなく役割で登録する。 */
export interface Actor {
  id: Id;
  name: string;
  kind: ActorKind;
  /** null なら、ID から決まる模様 (identicon) を表示する側で使う */
  icon: ActorIcon | null;
  /** "#rrggbb"。null なら、並び順から決まる色を表示する側で使う */
}

export type TimeUnit = "minute" | "hour" | "day" | "week" | "month";

export interface Duration {
  value: number;
  unit: TimeUnit;
}

export interface Outcome {
  id: Id;
  text: string;
  /** 渡し先。なければ null。 */
  recipientActorId: Id | null;
}

/** 定期・時刻 */
export interface ScheduleTrigger {
  id: Id;
  kind: "schedule";
  text: string;
}

/** 外部の出来事 */
export interface ExternalTrigger {
  id: Id;
  kind: "external";
  text: string;
}

/**
 * 他ブロックの成果。
 * outcomeIds が複数なら「すべてそろったら」。空なら参照先が消えた未設定の状態。
 */
export interface OutcomeTrigger {
  id: Id;
  kind: "outcome";
  outcomeIds: Id[];
  /** 例: 「追加から6ヶ月後」。なければ空文字。 */
  condition: string;
}

export type Trigger = ScheduleTrigger | ExternalTrigger | OutcomeTrigger;

export interface Resource {
  id: Id;
  name: string;
  url: string;
}

/**
 * ブロック。childIds が空なら末端、1つ以上あれば親。
 * 親は name だけを持ち、triggers / actorId / outcomes は持たない (子から導出する)。
 */
export interface Block {
  id: Id;
  parentId: Id | null;
  childIds: Id[];
  name: string;
  /** いつ。複数ある場合は「どれか1つが起きたら」。 */
  triggers: Trigger[];
  /** 誰が */
  actorId: Id | null;
  /** 何を */
  what: string;
  /** 成果 */
  outcomes: Outcome[];
  duration: Duration | null;
  waitTime: Duration | null;
  /** 費用 (円) */
  cost: number | null;
  /** 課題メモ */
  issue: string;
  resources: Resource[];
  note: string;
}

export const FORMAT_VERSION = 1;

export interface Diagram {
  formatVersion: typeof FORMAT_VERSION;
  id: Id;
  name: string;
  rootIds: Id[];
  blocks: Record<Id, Block>;
  actors: Record<Id, Actor>;
  /** レーンの並び順 */
  actorOrder: Id[];
}
