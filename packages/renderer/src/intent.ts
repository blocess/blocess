/**
 * 利用者の操作を表す通知 (Intent) と、それを図に適用する純粋な関数。
 * 描画部品は図を書き換えず、Intent を外に出すだけにする。
 */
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
  removeBlock,
  removeOutcome,
  removeResource,
  removeTrigger,
  unbundleTrigger,
  ungroup,
  updateBlock,
  updateOutcome,
  updateResource,
  updateTrigger,
  type BlockPatch,
  type Diagram,
  type Id,
  type IdGenerator,
} from "@blocess/core";

export type Intent =
  | { type: "updateBlock"; blockId: Id; patch: BlockPatch }
  /** 名前で担当者を決める。空なら未設定に戻し、未登録の名前なら社内の登場人物として登録する。 */
  | { type: "setActorByName"; blockId: Id; name: string }
  | { type: "addTrigger"; blockId: Id; kind: "schedule" | "external" }
  | {
      type: "updateTrigger";
      blockId: Id;
      triggerId: Id;
      patch: { kind?: "schedule" | "external"; text?: string; condition?: string };
    }
  | { type: "removeTrigger"; blockId: Id; triggerId: Id }
  | { type: "addOutcome"; blockId: Id }
  | { type: "updateOutcome"; outcomeId: Id; text: string }
  | { type: "removeOutcome"; outcomeId: Id }
  /** 成果の渡し先。null で渡し先なしに戻す。 */
  | { type: "setOutcomeRecipient"; outcomeId: Id; actorId: Id | null }
  /** 成果に紐づく「いつ」を束ねて「すべてそろったら」にする。 */
  | { type: "bundleTriggers"; blockId: Id; triggerIds: Id[] }
  | { type: "unbundleTrigger"; blockId: Id; triggerId: Id }
  /** 同じ階層のブロックを、新しい親で包む。 */
  | { type: "group"; blockIds: Id[] }
  | { type: "addResource"; blockId: Id }
  | { type: "updateResource"; blockId: Id; resourceId: Id; patch: { name?: string; url?: string } }
  | { type: "removeResource"; blockId: Id; resourceId: Id }
  /** 成果の + を押した。after は、閉じた親の + から親の外に続きを作るときに渡す。 */
  | { type: "addNext"; source: { outcomeId: Id } | { blockId: Id }; after?: Id }
  /** 成果の + を引きずって、既存のブロックに落とした。 */
  | { type: "connect"; outcomeId: Id; targetBlockId: Id }
  | { type: "disconnect"; blockId: Id; triggerId: Id; outcomeId: Id }
  | { type: "decompose"; blockId: Id }
  | { type: "ungroup"; blockId: Id }
  | { type: "removeBlock"; blockId: Id };

export interface IntentResult {
  diagram: Diagram;
  /** この操作で開いた状態にするべき親 (分解した直後のブロック) */
  expand?: Id;
}

/** Intent を図に適用する。できない操作は CoreError を投げる。 */
export function applyIntent(diagram: Diagram, ids: IdGenerator, intent: Intent): IntentResult {
  switch (intent.type) {
    case "updateBlock":
      return { diagram: updateBlock(diagram, intent.blockId, intent.patch) };
    case "setActorByName": {
      const name = intent.name.trim();
      if (name === "") return { diagram: updateBlock(diagram, intent.blockId, { actorId: null }) };
      const existing = Object.values(diagram.actors).find((actor) => actor.name === name);
      if (existing) return { diagram: updateBlock(diagram, intent.blockId, { actorId: existing.id }) };
      const added = addActor(diagram, ids, { name, kind: "internal" });
      return { diagram: updateBlock(added.diagram, intent.blockId, { actorId: added.actorId }) };
    }
    case "addTrigger":
      return { diagram: addTrigger(diagram, ids, intent.blockId, { kind: intent.kind }).diagram };
    case "updateTrigger":
      return { diagram: updateTrigger(diagram, intent.blockId, intent.triggerId, intent.patch) };
    case "removeTrigger":
      return { diagram: removeTrigger(diagram, intent.blockId, intent.triggerId) };
    case "addOutcome":
      return { diagram: addOutcome(diagram, ids, intent.blockId).diagram };
    case "updateOutcome":
      return { diagram: updateOutcome(diagram, intent.outcomeId, { text: intent.text }) };
    case "removeOutcome":
      return { diagram: removeOutcome(diagram, intent.outcomeId) };
    case "setOutcomeRecipient":
      return { diagram: updateOutcome(diagram, intent.outcomeId, { recipientActorId: intent.actorId }) };
    case "bundleTriggers":
      return { diagram: bundleTriggers(diagram, intent.blockId, intent.triggerIds) };
    case "unbundleTrigger":
      return { diagram: unbundleTrigger(diagram, ids, intent.blockId, intent.triggerId) };
    case "group": {
      const grouped = group(diagram, ids, intent.blockIds);
      return { diagram: grouped.diagram, expand: grouped.parentId };
    }
    case "addResource":
      return { diagram: addResource(diagram, ids, intent.blockId, { name: "" }).diagram };
    case "updateResource":
      return { diagram: updateResource(diagram, intent.blockId, intent.resourceId, intent.patch) };
    case "removeResource":
      return { diagram: removeResource(diagram, intent.blockId, intent.resourceId) };
    case "addNext":
      return {
        diagram: addNextBlock(
          diagram,
          ids,
          intent.source,
          intent.after === undefined ? {} : { after: intent.after },
        ).diagram,
      };
    case "connect":
      return { diagram: connect(diagram, ids, intent.outcomeId, intent.targetBlockId).diagram };
    case "disconnect":
      return { diagram: disconnect(diagram, intent.blockId, intent.triggerId, intent.outcomeId) };
    case "decompose":
      return { diagram: decompose(diagram, ids, intent.blockId).diagram, expand: intent.blockId };
    case "ungroup":
      return { diagram: ungroup(diagram, intent.blockId) };
    case "removeBlock":
      return { diagram: removeBlock(diagram, intent.blockId) };
  }
}
