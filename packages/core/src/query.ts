import { CoreError } from "./errors.ts";
import type { Actor, Block, Diagram, Id, Outcome } from "./types.ts";

export function getBlock(diagram: Diagram, blockId: Id): Block {
  const block = diagram.blocks[blockId];
  if (!block) throw new CoreError("block-not-found", `block ${blockId} がありません`);
  return block;
}

export function getActor(diagram: Diagram, actorId: Id): Actor {
  const actor = diagram.actors[actorId];
  if (!actor) throw new CoreError("actor-not-found", `actor ${actorId} がありません`);
  return actor;
}

export function isLeaf(block: Block): boolean {
  return block.childIds.length === 0;
}

/** 同じ階層の並び。 */
export function siblingIds(diagram: Diagram, block: Block): Id[] {
  return block.parentId === null ? diagram.rootIds : getBlock(diagram, block.parentId).childIds;
}

/** 自分を含む子孫を、表示順 (深さ優先) で返す。 */
export function subtreeIds(diagram: Diagram, blockId: Id): Id[] {
  const result: Id[] = [];
  const visit = (id: Id): void => {
    result.push(id);
    for (const childId of getBlock(diagram, id).childIds) visit(childId);
  };
  visit(blockId);
  return result;
}

/** すべてのブロックを表示順で返す。 */
export function allBlockIds(diagram: Diagram): Id[] {
  return diagram.rootIds.flatMap((id) => subtreeIds(diagram, id));
}

/** 自分を含む子孫のうち、末端のブロックだけを返す。 */
export function leafIds(diagram: Diagram, blockId: Id): Id[] {
  return subtreeIds(diagram, blockId).filter((id) => isLeaf(getBlock(diagram, id)));
}

/** 親から根に向かう順で祖先を返す (自分は含まない)。 */
export function ancestorIds(diagram: Diagram, blockId: Id): Id[] {
  const result: Id[] = [];
  let parentId = getBlock(diagram, blockId).parentId;
  while (parentId !== null) {
    result.push(parentId);
    parentId = getBlock(diagram, parentId).parentId;
  }
  return result;
}

export interface OutcomeLocation {
  block: Block;
  outcome: Outcome;
}

export function findOutcome(diagram: Diagram, outcomeId: Id): OutcomeLocation | undefined {
  for (const block of Object.values(diagram.blocks)) {
    const outcome = block.outcomes.find((o) => o.id === outcomeId);
    if (outcome) return { block, outcome };
  }
  return undefined;
}

export function getOutcome(diagram: Diagram, outcomeId: Id): OutcomeLocation {
  const found = findOutcome(diagram, outcomeId);
  if (!found) throw new CoreError("outcome-not-found", `outcome ${outcomeId} がありません`);
  return found;
}

/** 成果の ID から、それを持つブロックの ID を引く表。 */
export function outcomeOwners(diagram: Diagram): Map<Id, Id> {
  const owners = new Map<Id, Id>();
  for (const block of Object.values(diagram.blocks)) {
    for (const outcome of block.outcomes) owners.set(outcome.id, block.id);
  }
  return owners;
}

/** 成果から「いつ」へのつながり 1 本。パスとして描く単位。 */
export interface Link {
  outcomeId: Id;
  fromBlockId: Id;
  toBlockId: Id;
  triggerId: Id;
  condition: string;
  /** 「すべてそろったら」で束ねられているか */
  bundled: boolean;
}

/** すべてのつながりを表示順で返す。参照先のない成果は含めない。 */
export function listLinks(diagram: Diagram): Link[] {
  const owners = outcomeOwners(diagram);
  const links: Link[] = [];
  for (const blockId of allBlockIds(diagram)) {
    for (const trigger of getBlock(diagram, blockId).triggers) {
      if (trigger.kind !== "outcome") continue;
      for (const outcomeId of trigger.outcomeIds) {
        const fromBlockId = owners.get(outcomeId);
        if (fromBlockId === undefined) continue;
        links.push({
          outcomeId,
          fromBlockId,
          toBlockId: blockId,
          triggerId: trigger.id,
          condition: trigger.condition,
          bundled: trigger.outcomeIds.length > 1,
        });
      }
    }
  }
  return links;
}
