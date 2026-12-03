/**
 * 図に対する操作。すべて「元の図を受け取り、新しい図を返す」純粋な関数で、
 * 引数の図は書き換えない。
 */
import { CoreError } from "./errors.ts";
import { isValidActorIcon } from "./actor-style.ts";
import {
  allBlockIds,
  getActor,
  getBlock,
  getOutcome,
  isLeaf,
  siblingIds,
  subtreeIds,
} from "./query.ts";
import {
  FORMAT_VERSION,
  type Actor,
  type ActorIcon,
  type ActorKind,
  type Block,
  type Diagram,
  type Duration,
  type Id,
  type IdGenerator,
  type Outcome,
  type OutcomeTrigger,
  type Resource,
  type Trigger,
} from "./types.ts";

// ---------------------------------------------------------------- 内部の道具

function emptyBlock(id: Id, parentId: Id | null): Block {
  return {
    id,
    parentId,
    childIds: [],
    name: "",
    triggers: [],
    actorId: null,
    what: "",
    outcomes: [],
    duration: null,
    waitTime: null,
    cost: null,
    issue: "",
    resources: [],
    note: "",
  };
}

function putBlocks(diagram: Diagram, ...blocks: Block[]): Diagram {
  const next = { ...diagram.blocks };
  for (const block of blocks) next[block.id] = block;
  return { ...diagram, blocks: next };
}

function patchBlock(diagram: Diagram, blockId: Id, patch: Partial<Block>): Diagram {
  return putBlocks(diagram, { ...getBlock(diagram, blockId), ...patch });
}

/** 同じ階層の並びを差し替える。 */
function setSiblings(diagram: Diagram, parentId: Id | null, ids: Id[]): Diagram {
  return parentId === null
    ? { ...diagram, rootIds: ids }
    : patchBlock(diagram, parentId, { childIds: ids });
}

function requireLeaf(diagram: Diagram, blockId: Id): Block {
  const block = getBlock(diagram, blockId);
  if (!isLeaf(block)) {
    throw new CoreError("not-a-leaf", `block ${blockId} は子を持つため、この操作はできません`);
  }
  return block;
}

function requireTrigger(block: Block, triggerId: Id): Trigger {
  const trigger = block.triggers.find((t) => t.id === triggerId);
  if (!trigger) {
    throw new CoreError("trigger-not-found", `trigger ${triggerId} が block ${block.id} にありません`);
  }
  return trigger;
}

/** 消えた成果への参照を「いつ」から取り除く。空になった「いつ」は未設定として残す。 */
function scrubOutcomes(diagram: Diagram, removed: ReadonlySet<Id>): Diagram {
  if (removed.size === 0) return diagram;
  const changed: Block[] = [];
  for (const block of Object.values(diagram.blocks)) {
    let touched = false;
    const triggers = block.triggers.map((trigger) => {
      if (trigger.kind !== "outcome" || !trigger.outcomeIds.some((id) => removed.has(id))) {
        return trigger;
      }
      touched = true;
      return { ...trigger, outcomeIds: trigger.outcomeIds.filter((id) => !removed.has(id)) };
    });
    if (touched) changed.push({ ...block, triggers });
  }
  return changed.length === 0 ? diagram : putBlocks(diagram, ...changed);
}

function checkDuration(value: Duration | null | undefined, label: string): void {
  if (value && !(Number.isFinite(value.value) && value.value >= 0)) {
    throw new CoreError("invalid-value", `${label} は 0 以上の数値にしてください`);
  }
}

// ---------------------------------------------------------------- 図

/** 空のブロック 1 つを持つ図を作る。 */
export function createDiagram(ids: IdGenerator, name = ""): Diagram {
  const id = ids();
  const block = emptyBlock(ids(), null);
  return {
    formatVersion: FORMAT_VERSION,
    id,
    name,
    rootIds: [block.id],
    blocks: { [block.id]: block },
    actors: {},
    actorOrder: [],
  };
}

export function renameDiagram(diagram: Diagram, name: string): Diagram {
  return { ...diagram, name };
}

/** 図を複製する。すべての ID を振り直す。 */
export function duplicateDiagram(diagram: Diagram, ids: IdGenerator, name = diagram.name): Diagram {
  const id = ids();
  const actorMap = new Map<Id, Id>();
  const blockMap = new Map<Id, Id>();
  const outcomeMap = new Map<Id, Id>();
  for (const actorId of diagram.actorOrder) actorMap.set(actorId, ids());
  const order = allBlockIds(diagram);
  for (const blockId of order) {
    blockMap.set(blockId, ids());
    for (const outcome of getBlock(diagram, blockId).outcomes) outcomeMap.set(outcome.id, ids());
  }
  const mapped = (map: Map<Id, Id>, old: Id): Id => map.get(old) as Id;
  const mapActor = (old: Id | null): Id | null => (old === null ? null : (actorMap.get(old) ?? null));

  const actors: Record<Id, Actor> = {};
  for (const actorId of diagram.actorOrder) {
    const actor = getActor(diagram, actorId);
    actors[mapped(actorMap, actorId)] = { ...actor, id: mapped(actorMap, actorId) };
  }
  const blocks: Record<Id, Block> = {};
  for (const blockId of order) {
    const block = getBlock(diagram, blockId);
    const newId = mapped(blockMap, blockId);
    blocks[newId] = {
      ...block,
      id: newId,
      parentId: block.parentId === null ? null : mapped(blockMap, block.parentId),
      childIds: block.childIds.map((c) => mapped(blockMap, c)),
      actorId: mapActor(block.actorId),
      triggers: block.triggers.map((trigger) =>
        trigger.kind === "outcome"
          ? {
              ...trigger,
              id: ids(),
              outcomeIds: trigger.outcomeIds.flatMap((o) => outcomeMap.get(o) ?? []),
            }
          : { ...trigger, id: ids() },
      ),
      outcomes: block.outcomes.map((outcome) => ({
        ...outcome,
        id: mapped(outcomeMap, outcome.id),
        recipientActorId: mapActor(outcome.recipientActorId),
      })),
      resources: block.resources.map((resource) => ({ ...resource, id: ids() })),
    };
  }
  return {
    formatVersion: FORMAT_VERSION,
    id,
    name,
    rootIds: diagram.rootIds.map((r) => mapped(blockMap, r)),
    blocks,
    actors,
    actorOrder: diagram.actorOrder.map((a) => mapped(actorMap, a)),
  };
}

// ---------------------------------------------------------------- 登場人物

function checkActorName(diagram: Diagram, name: string, selfId: Id | null): string {
  const trimmed = name.trim();
  if (trimmed === "") throw new CoreError("invalid-value", "登場人物の名前が空です");
  const duplicate = Object.values(diagram.actors).some(
    (actor) => actor.id !== selfId && actor.name === trimmed,
  );
  if (duplicate) {
    throw new CoreError("actor-name-duplicate", `登場人物「${trimmed}」は登録済みです`);
  }
  return trimmed;
}

function checkActorIcon(icon: ActorIcon | null | undefined): void {
  if (icon != null && !isValidActorIcon(icon)) throw new CoreError("invalid-value", "アイコンの指定が正しくありません");
}

export function addActor(
  diagram: Diagram,
  ids: IdGenerator,
  input: { name: string; kind: ActorKind; icon?: ActorIcon | null },
): { diagram: Diagram; actorId: Id } {
  const name = checkActorName(diagram, input.name, null);
  checkActorIcon(input.icon);
  const actor: Actor = { id: ids(), name, kind: input.kind, icon: input.icon ?? null };
  return {
    diagram: {
      ...diagram,
      actors: { ...diagram.actors, [actor.id]: actor },
      actorOrder: [...diagram.actorOrder, actor.id],
    },
    actorId: actor.id,
  };
}

export function updateActor(
  diagram: Diagram,
  actorId: Id,
  patch: { name?: string; kind?: ActorKind; icon?: ActorIcon | null },
): Diagram {
  const actor = getActor(diagram, actorId);
  checkActorIcon(patch.icon);
  const next: Actor = {
    ...actor,
    name: patch.name === undefined ? actor.name : checkActorName(diagram, patch.name, actorId),
    kind: patch.kind ?? actor.kind,
    icon: patch.icon === undefined ? actor.icon : patch.icon,
  };
  return { ...diagram, actors: { ...diagram.actors, [actorId]: next } };
}

/** 登場人物を消す。担当者・渡し先として参照していた箇所は未設定に戻す。 */
export function removeActor(diagram: Diagram, actorId: Id): Diagram {
  getActor(diagram, actorId);
  const actors = { ...diagram.actors };
  delete actors[actorId];
  const changed: Block[] = [];
  for (const block of Object.values(diagram.blocks)) {
    const usesAsRecipient = block.outcomes.some((o) => o.recipientActorId === actorId);
    if (block.actorId !== actorId && !usesAsRecipient) continue;
    changed.push({
      ...block,
      actorId: block.actorId === actorId ? null : block.actorId,
      outcomes: block.outcomes.map((o) =>
        o.recipientActorId === actorId ? { ...o, recipientActorId: null } : o,
      ),
    });
  }
  return putBlocks(
    { ...diagram, actors, actorOrder: diagram.actorOrder.filter((id) => id !== actorId) },
    ...changed,
  );
}

/** レーンの並び順を変える。 */
export function moveActor(diagram: Diagram, actorId: Id, toIndex: number): Diagram {
  getActor(diagram, actorId);
  const rest = diagram.actorOrder.filter((id) => id !== actorId);
  if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex > rest.length) {
    throw new CoreError("invalid-value", `並び順 ${toIndex} は範囲外です`);
  }
  return { ...diagram, actorOrder: [...rest.slice(0, toIndex), actorId, ...rest.slice(toIndex)] };
}

// ---------------------------------------------------------------- ブロックの項目

export interface BlockPatch {
  name?: string;
  what?: string;
  actorId?: Id | null;
  duration?: Duration | null;
  waitTime?: Duration | null;
  cost?: number | null;
  issue?: string;
  note?: string;
}

/** 親ブロックで変更できるのは name だけ。 */
export function updateBlock(diagram: Diagram, blockId: Id, patch: BlockPatch): Diagram {
  const block = getBlock(diagram, blockId);
  const keys = Object.keys(patch).filter((key) => patch[key as keyof BlockPatch] !== undefined);
  if (!isLeaf(block) && keys.some((key) => key !== "name")) {
    throw new CoreError("not-a-leaf", `block ${blockId} は子を持つため、名前以外は変更できません`);
  }
  if (patch.actorId != null) getActor(diagram, patch.actorId);
  checkDuration(patch.duration, "所要時間");
  checkDuration(patch.waitTime, "待ち時間");
  if (patch.cost != null && !(Number.isFinite(patch.cost) && patch.cost >= 0)) {
    throw new CoreError("invalid-value", "費用は 0 以上の数値にしてください");
  }
  const next: Block = { ...block };
  for (const key of keys) {
    (next as unknown as Record<string, unknown>)[key] = patch[key as keyof BlockPatch];
  }
  return putBlocks(diagram, next);
}

export function addResource(
  diagram: Diagram,
  ids: IdGenerator,
  blockId: Id,
  input: { name: string; url?: string },
): { diagram: Diagram; resourceId: Id } {
  const block = requireLeaf(diagram, blockId);
  const resource: Resource = { id: ids(), name: input.name, url: input.url ?? "" };
  return {
    diagram: putBlocks(diagram, { ...block, resources: [...block.resources, resource] }),
    resourceId: resource.id,
  };
}

export function updateResource(
  diagram: Diagram,
  blockId: Id,
  resourceId: Id,
  patch: { name?: string; url?: string },
): Diagram {
  const block = getBlock(diagram, blockId);
  if (!block.resources.some((r) => r.id === resourceId)) {
    throw new CoreError("resource-not-found", `resource ${resourceId} がありません`);
  }
  const resources = block.resources.map((r) =>
    r.id === resourceId ? { ...r, name: patch.name ?? r.name, url: patch.url ?? r.url } : r,
  );
  return putBlocks(diagram, { ...block, resources });
}

export function removeResource(diagram: Diagram, blockId: Id, resourceId: Id): Diagram {
  const block = getBlock(diagram, blockId);
  if (!block.resources.some((r) => r.id === resourceId)) {
    throw new CoreError("resource-not-found", `resource ${resourceId} がありません`);
  }
  return putBlocks(diagram, {
    ...block,
    resources: block.resources.filter((r) => r.id !== resourceId),
  });
}

// ---------------------------------------------------------------- 成果

export function addOutcome(
  diagram: Diagram,
  ids: IdGenerator,
  blockId: Id,
  input: { text?: string; recipientActorId?: Id | null } = {},
): { diagram: Diagram; outcomeId: Id } {
  const block = requireLeaf(diagram, blockId);
  if (input.recipientActorId != null) getActor(diagram, input.recipientActorId);
  const outcome: Outcome = {
    id: ids(),
    text: input.text ?? "",
    recipientActorId: input.recipientActorId ?? null,
  };
  return {
    diagram: putBlocks(diagram, { ...block, outcomes: [...block.outcomes, outcome] }),
    outcomeId: outcome.id,
  };
}

export function updateOutcome(
  diagram: Diagram,
  outcomeId: Id,
  patch: { text?: string; recipientActorId?: Id | null },
): Diagram {
  const { block } = getOutcome(diagram, outcomeId);
  if (patch.recipientActorId != null) getActor(diagram, patch.recipientActorId);
  const outcomes = block.outcomes.map((o) =>
    o.id === outcomeId
      ? {
          ...o,
          text: patch.text ?? o.text,
          recipientActorId:
            patch.recipientActorId === undefined ? o.recipientActorId : patch.recipientActorId,
        }
      : o,
  );
  return putBlocks(diagram, { ...block, outcomes });
}

/** 成果を消す。参照していた「いつ」は未設定として残る。 */
export function removeOutcome(diagram: Diagram, outcomeId: Id): Diagram {
  const { block } = getOutcome(diagram, outcomeId);
  const next = putBlocks(diagram, {
    ...block,
    outcomes: block.outcomes.filter((o) => o.id !== outcomeId),
  });
  return scrubOutcomes(next, new Set([outcomeId]));
}

// ---------------------------------------------------------------- いつ

/** 成果に紐づかない「いつ」(定期・時刻 / 外部の出来事) を足す。左端の + に対応する。 */
export function addTrigger(
  diagram: Diagram,
  ids: IdGenerator,
  blockId: Id,
  input: { kind: "schedule" | "external"; text?: string },
): { diagram: Diagram; triggerId: Id } {
  const block = requireLeaf(diagram, blockId);
  const trigger: Trigger = { id: ids(), kind: input.kind, text: input.text ?? "" };
  return {
    diagram: putBlocks(diagram, { ...block, triggers: [...block.triggers, trigger] }),
    triggerId: trigger.id,
  };
}

/**
 * 「いつ」を書き換える。
 * 定期・外部は kind と text、成果は condition (パス上の条件) を変更できる。
 */
export function updateTrigger(
  diagram: Diagram,
  blockId: Id,
  triggerId: Id,
  patch: { kind?: "schedule" | "external"; text?: string; condition?: string },
): Diagram {
  const block = getBlock(diagram, blockId);
  const trigger = requireTrigger(block, triggerId);
  let next: Trigger;
  if (trigger.kind === "outcome") {
    if (patch.kind !== undefined || patch.text !== undefined) {
      throw new CoreError("invalid-value", "成果に紐づく「いつ」で変更できるのは条件だけです");
    }
    next = { ...trigger, condition: patch.condition ?? trigger.condition };
  } else {
    if (patch.condition !== undefined) {
      throw new CoreError("invalid-value", "条件を書けるのは成果に紐づく「いつ」だけです");
    }
    next = { ...trigger, kind: patch.kind ?? trigger.kind, text: patch.text ?? trigger.text };
  }
  return putBlocks(diagram, {
    ...block,
    triggers: block.triggers.map((t) => (t.id === triggerId ? next : t)),
  });
}

export function removeTrigger(diagram: Diagram, blockId: Id, triggerId: Id): Diagram {
  const block = getBlock(diagram, blockId);
  requireTrigger(block, triggerId);
  return putBlocks(diagram, {
    ...block,
    triggers: block.triggers.filter((t) => t.id !== triggerId),
  });
}

// ---------------------------------------------------------------- 接続

/**
 * 成果を既存のブロックにつなぐ。成果の + を引きずって落とす操作に対応する。
 * つなぎ先は子を持たないブロックに限る。
 */
export function connect(
  diagram: Diagram,
  ids: IdGenerator,
  outcomeId: Id,
  targetBlockId: Id,
): { diagram: Diagram; triggerId: Id } {
  const { block: source } = getOutcome(diagram, outcomeId);
  const target = requireLeaf(diagram, targetBlockId);
  if (source.id === target.id) {
    throw new CoreError("self-link", "ブロックを自分自身の成果にはつなげません");
  }
  const exists = target.triggers.some(
    (t) => t.kind === "outcome" && t.outcomeIds.includes(outcomeId),
  );
  if (exists) throw new CoreError("already-connected", "この成果は接続済みです");
  const trigger: OutcomeTrigger = { id: ids(), kind: "outcome", outcomeIds: [outcomeId], condition: "" };
  return {
    diagram: putBlocks(diagram, { ...target, triggers: [...target.triggers, trigger] }),
    triggerId: trigger.id,
  };
}

/** パスを 1 本消す。束の最後の 1 本なら「いつ」ごと消す。 */
export function disconnect(diagram: Diagram, blockId: Id, triggerId: Id, outcomeId: Id): Diagram {
  const block = getBlock(diagram, blockId);
  const trigger = requireTrigger(block, triggerId);
  if (trigger.kind !== "outcome" || !trigger.outcomeIds.includes(outcomeId)) {
    throw new CoreError("outcome-not-found", `trigger ${triggerId} は outcome ${outcomeId} を参照していません`);
  }
  const outcomeIds = trigger.outcomeIds.filter((id) => id !== outcomeId);
  const triggers =
    outcomeIds.length === 0
      ? block.triggers.filter((t) => t.id !== triggerId)
      : block.triggers.map((t) => (t.id === triggerId ? { ...trigger, outcomeIds } : t));
  return putBlocks(diagram, { ...block, triggers });
}

/**
 * 同じブロックに入る複数のパスを「すべてそろったら」に束ねる。
 * 先頭の「いつ」に統合し、条件は最初に書かれているものを引き継ぐ。
 */
export function bundleTriggers(diagram: Diagram, blockId: Id, triggerIds: Id[]): Diagram {
  const block = getBlock(diagram, blockId);
  const selected = new Set(triggerIds);
  if (selected.size < 2 || selected.size !== triggerIds.length) {
    throw new CoreError("invalid-selection", "束ねるには異なる「いつ」を 2 つ以上選んでください");
  }
  const targets: OutcomeTrigger[] = [];
  for (const trigger of block.triggers) {
    if (!selected.has(trigger.id)) continue;
    if (trigger.kind !== "outcome") {
      throw new CoreError("invalid-selection", "束ねられるのは成果に紐づく「いつ」だけです");
    }
    targets.push(trigger);
  }
  const first = targets[0];
  if (!first || targets.length !== selected.size) {
    throw new CoreError("trigger-not-found", "選んだ「いつ」がブロックにありません");
  }
  const merged: OutcomeTrigger = {
    ...first,
    outcomeIds: [...new Set(targets.flatMap((t) => t.outcomeIds))],
    condition: targets.find((t) => t.condition !== "")?.condition ?? "",
  };
  const triggers = block.triggers
    .filter((t) => t.id === first.id || !selected.has(t.id))
    .map((t) => (t.id === first.id ? merged : t));
  return putBlocks(diagram, { ...block, triggers });
}

/** 束を解き、パス 1 本ごとの「いつ」に戻す。条件はそれぞれに写す。 */
export function unbundleTrigger(
  diagram: Diagram,
  ids: IdGenerator,
  blockId: Id,
  triggerId: Id,
): Diagram {
  const block = getBlock(diagram, blockId);
  const trigger = requireTrigger(block, triggerId);
  if (trigger.kind !== "outcome" || trigger.outcomeIds.length < 2) {
    throw new CoreError("invalid-selection", "束ねられた「いつ」ではありません");
  }
  const split: OutcomeTrigger[] = trigger.outcomeIds.map((outcomeId, index) => ({
    ...trigger,
    id: index === 0 ? trigger.id : ids(),
    outcomeIds: [outcomeId],
  }));
  return putBlocks(diagram, {
    ...block,
    triggers: block.triggers.flatMap((t) => (t.id === triggerId ? split : [t])),
  });
}

// ---------------------------------------------------------------- ブロックの追加と削除

/**
 * 成果の + を押して、次のブロックを作る。
 * - source に blockId を渡すと、空の成果を 1 行作ってからつなぐ (成果が未入力のブロック用)。
 * - 新しいブロックは after (既定は成果を持つブロック) の直後、同じ階層に置く。
 *   閉じた親の + から親の外に続きを作るときは、after に親の ID を渡す。
 */
export function addNextBlock(
  diagram: Diagram,
  ids: IdGenerator,
  source: { outcomeId: Id } | { blockId: Id },
  options: { after?: Id } = {},
): { diagram: Diagram; blockId: Id; outcomeId: Id } {
  let next = diagram;
  let outcomeId: Id;
  let sourceBlockId: Id;
  if ("outcomeId" in source) {
    outcomeId = source.outcomeId;
    sourceBlockId = getOutcome(diagram, outcomeId).block.id;
  } else {
    sourceBlockId = source.blockId;
    const added = addOutcome(diagram, ids, sourceBlockId);
    next = added.diagram;
    outcomeId = added.outcomeId;
  }
  const anchor = getBlock(next, options.after ?? sourceBlockId);
  const block = emptyBlock(ids(), anchor.parentId);
  block.triggers = [{ id: ids(), kind: "outcome", outcomeIds: [outcomeId], condition: "" }];
  const siblings = siblingIds(next, anchor);
  const index = siblings.indexOf(anchor.id);
  next = putBlocks(next, block);
  next = setSiblings(next, anchor.parentId, [
    ...siblings.slice(0, index + 1),
    block.id,
    ...siblings.slice(index + 1),
  ]);
  return { diagram: next, blockId: block.id, outcomeId };
}

/**
 * ブロックを子孫ごと消す。消えた成果を参照していた「いつ」は未設定として残る。
 * 図の最後の 1 ブロックは消せない。
 */
export function removeBlock(diagram: Diagram, blockId: Id): Diagram {
  const block = getBlock(diagram, blockId);
  if (block.parentId === null && diagram.rootIds.length === 1) {
    throw new CoreError("last-block", "図の最後のブロックは消せません");
  }
  const removedIds = subtreeIds(diagram, blockId);
  const removedOutcomes = new Set(
    removedIds.flatMap((id) => getBlock(diagram, id).outcomes.map((o) => o.id)),
  );
  const blocks = { ...diagram.blocks };
  for (const id of removedIds) delete blocks[id];
  let next: Diagram = { ...diagram, blocks };
  next = setSiblings(
    next,
    block.parentId,
    siblingIds(diagram, block).filter((id) => id !== blockId),
  );
  return scrubOutcomes(next, removedOutcomes);
}

// ---------------------------------------------------------------- 入れ子

/**
 * 分解: 末端のブロックを親にし、入力済みの内容を最初の子に移す。
 * 成果と「いつ」は ID ごと子に移るので、パスはそのまま子につながる。
 * 親には名前だけが残る (未入力なら「何を」の先頭行を名前にする)。
 */
export function decompose(
  diagram: Diagram,
  ids: IdGenerator,
  blockId: Id,
): { diagram: Diagram; childId: Id } {
  const block = requireLeaf(diagram, blockId);
  const child: Block = { ...block, id: ids(), parentId: blockId, childIds: [], name: "" };
  const parent: Block = {
    ...emptyBlock(blockId, block.parentId),
    name: block.name !== "" ? block.name : (block.what.split("\n")[0] ?? "").trim(),
    childIds: [child.id],
  };
  return { diagram: putBlocks(diagram, parent, child), childId: child.id };
}

/**
 * まとめる: 同じ階層のブロックを包む親を作る。
 * 親は選んだブロックのうち先頭の位置に入り、子は元の並び順を保つ。
 */
export function group(
  diagram: Diagram,
  ids: IdGenerator,
  blockIds: Id[],
  name = "",
): { diagram: Diagram; parentId: Id } {
  const selected = new Set(blockIds);
  const first = blockIds[0];
  if (first === undefined || selected.size !== blockIds.length) {
    throw new CoreError("invalid-selection", "まとめるブロックを重複なく 1 つ以上選んでください");
  }
  const outerParentId = getBlock(diagram, first).parentId;
  if (blockIds.some((id) => getBlock(diagram, id).parentId !== outerParentId)) {
    throw new CoreError("invalid-selection", "まとめられるのは同じ階層のブロックだけです");
  }
  const siblings = siblingIds(diagram, getBlock(diagram, first));
  const childIds = siblings.filter((id) => selected.has(id));
  const parent: Block = { ...emptyBlock(ids(), outerParentId), name, childIds };
  const position = siblings.findIndex((id) => selected.has(id));
  const rest = siblings.filter((id) => !selected.has(id));
  const before = siblings.slice(0, position).length;
  let next = putBlocks(
    diagram,
    parent,
    ...childIds.map((id) => ({ ...getBlock(diagram, id), parentId: parent.id })),
  );
  next = setSiblings(next, outerParentId, [
    ...rest.slice(0, before),
    parent.id,
    ...rest.slice(before),
  ]);
  return { diagram: next, parentId: parent.id };
}

/** 解除: 親だけを消し、子を 1 段上の同じ位置に出す。 */
export function ungroup(diagram: Diagram, blockId: Id): Diagram {
  const parent = getBlock(diagram, blockId);
  if (isLeaf(parent)) {
    throw new CoreError("not-a-parent", `block ${blockId} は子を持たないため、解除できません`);
  }
  const siblings = siblingIds(diagram, parent);
  const blocks = { ...diagram.blocks };
  delete blocks[blockId];
  for (const childId of parent.childIds) {
    blocks[childId] = { ...getBlock(diagram, childId), parentId: parent.parentId };
  }
  return setSiblings(
    { ...diagram, blocks },
    parent.parentId,
    siblings.flatMap((id) => (id === blockId ? parent.childIds : [id])),
  );
}
