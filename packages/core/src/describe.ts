/**
 * 図を、人や AI Agent が読みやすい形に要約する。
 * 入れ子をそのまま木にし、未入力の欄は省く。編集の命令 (commands.ts) に渡す ID はすべて含める。
 */
import { findFindings, type Finding } from "./derive.ts";
import { getBlock, isLeaf, outcomeOwners } from "./query.ts";
import type { ActorKind, Diagram, Duration, Id } from "./types.ts";

export interface TriggerOutline {
  id: Id;
  kind: "schedule" | "external" | "outcome";
  text?: string;
  /** kind が outcome のとき、待っている成果。複数なら「すべてそろったら」。空なら参照先が消えている。 */
  waitsFor?: { outcomeId: Id; blockId: Id; text: string }[];
  condition?: string;
}

export interface BlockOutline {
  id: Id;
  name?: string;
  /** 子を持つ親ブロックのときだけ入る。親は name だけを持つ。 */
  children?: BlockOutline[];
  actor?: { id: Id; name: string };
  what?: string;
  triggers?: TriggerOutline[];
  outcomes?: { id: Id; text: string; recipient?: { id: Id; name: string } }[];
  duration?: Duration;
  waitTime?: Duration;
  cost?: number;
  issue?: string;
  note?: string;
  resources?: { id: Id; name: string; url: string }[];
}

export interface DiagramOutline {
  id: Id;
  name: string;
  actors: { id: Id; name: string; kind: ActorKind }[];
  blocks: BlockOutline[];
  /** 入力の抜けと、ボトルネックの候補 */
  findings: Finding[];
}

export function describeDiagram(diagram: Diagram): DiagramOutline {
  const owners = outcomeOwners(diagram);
  const actorRef = (actorId: Id | null) => {
    const actor = actorId === null ? undefined : diagram.actors[actorId];
    return actor ? { id: actor.id, name: actor.name } : undefined;
  };
  const outcomeText = (outcomeId: Id): string => {
    const owner = owners.get(outcomeId);
    return (owner === undefined ? undefined : diagram.blocks[owner]?.outcomes.find((o) => o.id === outcomeId)?.text) ?? "";
  };

  const describeBlock = (blockId: Id): BlockOutline => {
    const block = getBlock(diagram, blockId);
    const outline: BlockOutline = { id: block.id };
    if (block.name !== "") outline.name = block.name;
    if (!isLeaf(block)) {
      outline.children = block.childIds.map(describeBlock);
      return outline;
    }
    const actor = actorRef(block.actorId);
    if (actor) outline.actor = actor;
    if (block.what !== "") outline.what = block.what;
    if (block.triggers.length > 0) {
      outline.triggers = block.triggers.map((trigger): TriggerOutline => {
        if (trigger.kind !== "outcome") return { id: trigger.id, kind: trigger.kind, text: trigger.text };
        return {
          id: trigger.id,
          kind: "outcome",
          waitsFor: trigger.outcomeIds.map((outcomeId) => ({
            outcomeId,
            blockId: owners.get(outcomeId) ?? "",
            text: outcomeText(outcomeId),
          })),
          ...(trigger.condition !== "" ? { condition: trigger.condition } : {}),
        };
      });
    }
    if (block.outcomes.length > 0) {
      outline.outcomes = block.outcomes.map((outcome) => {
        const recipient = actorRef(outcome.recipientActorId);
        return { id: outcome.id, text: outcome.text, ...(recipient ? { recipient } : {}) };
      });
    }
    if (block.duration) outline.duration = block.duration;
    if (block.waitTime) outline.waitTime = block.waitTime;
    if (block.cost !== null) outline.cost = block.cost;
    if (block.issue !== "") outline.issue = block.issue;
    if (block.note !== "") outline.note = block.note;
    if (block.resources.length > 0) outline.resources = block.resources;
    return outline;
  };

  return {
    id: diagram.id,
    name: diagram.name,
    actors: diagram.actorOrder.flatMap((actorId) => {
      const actor = diagram.actors[actorId];
      return actor ? [{ id: actor.id, name: actor.name, kind: actor.kind }] : [];
    }),
    blocks: diagram.rootIds.map(describeBlock),
    findings: findFindings(diagram),
  };
}
