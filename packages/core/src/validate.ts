/** 図の構造が壊れていないかの検査。操作の結果と、読み込んだ JSON の両方に使う。 */
import type { Diagram, Id } from "./types.ts";

export interface Problem {
  code:
    | "root-invalid"
    | "child-invalid"
    | "unreachable-block"
    | "block-visited-twice"
    | "block-key-mismatch"
    | "no-blocks"
    | "parent-has-content"
    | "actor-ref-invalid"
    | "actor-order-mismatch"
    | "duplicate-id"
    | "outcome-ref-invalid"
    | "self-link";
  id: Id;
  message: string;
}

export function validateDiagram(diagram: Diagram): Problem[] {
  const problems: Problem[] = [];
  const report = (code: Problem["code"], id: Id, message: string): void => {
    problems.push({ code, id, message });
  };

  // 親子関係: 根から辿って、すべてのブロックにちょうど 1 回ずつ届くこと
  if (diagram.rootIds.length === 0) report("no-blocks", diagram.id, "ブロックが 1 つもありません");
  const visited = new Set<Id>();
  const visit = (id: Id, parentId: Id | null): void => {
    const block = diagram.blocks[id];
    if (!block || block.parentId !== parentId) {
      report(
        parentId === null ? "root-invalid" : "child-invalid",
        id,
        `block ${id} が存在しないか、parentId が ${String(parentId)} と一致しません`,
      );
      return;
    }
    if (visited.has(id)) {
      report("block-visited-twice", id, `block ${id} が複数の場所から参照されています`);
      return;
    }
    visited.add(id);
    for (const childId of block.childIds) visit(childId, id);
  };
  for (const rootId of diagram.rootIds) visit(rootId, null);

  for (const [key, block] of Object.entries(diagram.blocks)) {
    if (key !== block.id) report("block-key-mismatch", key, `key ${key} と block.id ${block.id} が違います`);
    if (!visited.has(key)) report("unreachable-block", key, `block ${key} に根から届きません`);
  }

  // 登場人物
  const actorIds = Object.keys(diagram.actors);
  const orderOk =
    diagram.actorOrder.length === actorIds.length &&
    new Set(diagram.actorOrder).size === actorIds.length &&
    diagram.actorOrder.every((id) => diagram.actors[id]?.id === id);
  if (!orderOk) report("actor-order-mismatch", diagram.id, "actorOrder と actors が一致しません");

  // ブロックの中身
  const seen = new Set<Id>([diagram.id, ...Object.keys(diagram.blocks), ...actorIds]);
  if (seen.size !== 1 + Object.keys(diagram.blocks).length + actorIds.length) {
    report("duplicate-id", diagram.id, "図・ブロック・登場人物の ID が重複しています");
  }
  const claim = (id: Id): void => {
    if (seen.has(id)) report("duplicate-id", id, `ID ${id} が重複しています`);
    seen.add(id);
  };
  const owners = new Map<Id, Id>();
  for (const block of Object.values(diagram.blocks)) {
    for (const outcome of block.outcomes) {
      claim(outcome.id);
      owners.set(outcome.id, block.id);
    }
  }
  for (const block of Object.values(diagram.blocks)) {
    if (
      block.childIds.length > 0 &&
      (block.triggers.length > 0 || block.outcomes.length > 0 || block.actorId !== null)
    ) {
      report("parent-has-content", block.id, `親 block ${block.id} が「いつ」・担当者・成果を持っています`);
    }
    if (block.actorId !== null && !diagram.actors[block.actorId]) {
      report("actor-ref-invalid", block.id, `block ${block.id} の担当者 ${block.actorId} がありません`);
    }
    for (const outcome of block.outcomes) {
      if (outcome.recipientActorId !== null && !diagram.actors[outcome.recipientActorId]) {
        report("actor-ref-invalid", outcome.id, `outcome ${outcome.id} の渡し先がありません`);
      }
    }
    for (const resource of block.resources) claim(resource.id);
    for (const trigger of block.triggers) {
      claim(trigger.id);
      if (trigger.kind !== "outcome") continue;
      for (const outcomeId of trigger.outcomeIds) {
        const owner = owners.get(outcomeId);
        if (owner === undefined) {
          report("outcome-ref-invalid", trigger.id, `trigger ${trigger.id} の参照先 ${outcomeId} がありません`);
        } else if (owner === block.id) {
          report("self-link", trigger.id, `block ${block.id} が自分自身の成果を参照しています`);
        }
      }
    }
  }
  return problems;
}
