import { describe, expect, it } from "vitest";
import { createDiagram, createSequentialIdGenerator, getBlock, listLinks, validateDiagram, type Id } from "@blocess/core";
import { identiconCells } from "../src/actor.tsx";
import { applyIntent } from "../src/intent.ts";

describe("applyIntent", () => {
  it("名前で担当者を決める。未登録なら登録し、登録済みなら再利用し、空なら外す", () => {
    const ids = createSequentialIdGenerator();
    let d = createDiagram(ids);
    const block = d.rootIds[0] as Id;
    d = applyIntent(d, ids, { type: "setActorByName", blockId: block, name: " 営業担当者 " }).diagram;
    const actorId = getBlock(d, block).actorId as Id;
    expect(d.actors[actorId]).toMatchObject({ name: "営業担当者", kind: "internal" });
    const next = applyIntent(d, ids, { type: "addNext", source: { blockId: block } }).diagram;
    const second = next.rootIds[1] as Id;
    d = applyIntent(next, ids, { type: "setActorByName", blockId: second, name: "営業担当者" }).diagram;
    expect(getBlock(d, second).actorId).toBe(actorId);
    expect(d.actorOrder).toHaveLength(1);
    d = applyIntent(d, ids, { type: "setActorByName", blockId: second, name: "" }).diagram;
    expect(getBlock(d, second).actorId).toBeNull();
    expect(validateDiagram(d)).toEqual([]);
  });

  it("分解は、開くべき親を返す", () => {
    const ids = createSequentialIdGenerator();
    const d = createDiagram(ids);
    const block = d.rootIds[0] as Id;
    const result = applyIntent(d, ids, { type: "decompose", blockId: block });
    expect(result.expand).toBe(block);
    expect(getBlock(result.diagram, block).childIds).toHaveLength(1);
  });

  it("追加したブロックはパスでつながる", () => {
    const ids = createSequentialIdGenerator();
    const d = createDiagram(ids);
    const result = applyIntent(d, ids, { type: "addNext", source: { blockId: d.rootIds[0] as Id } });
    expect(listLinks(result.diagram)).toHaveLength(1);
  });

  it("道具・資料を追加し、書き換え、消す", () => {
    const ids = createSequentialIdGenerator();
    let d = createDiagram(ids);
    const block = d.rootIds[0] as Id;
    d = applyIntent(d, ids, { type: "addResource", blockId: block }).diagram;
    const resourceId = getBlock(d, block).resources[0]?.id as Id;
    d = applyIntent(d, ids, { type: "updateResource", blockId: block, resourceId, patch: { name: "請求書の雛形" } }).diagram;
    expect(getBlock(d, block).resources).toEqual([{ id: resourceId, name: "請求書の雛形", url: "" }]);
    d = applyIntent(d, ids, { type: "removeResource", blockId: block, resourceId }).diagram;
    expect(getBlock(d, block).resources).toEqual([]);
    expect(validateDiagram(d)).toEqual([]);
  });

  it("まとめると、新しい親を開くべき親として返す", () => {
    const ids = createSequentialIdGenerator();
    let d = createDiagram(ids);
    const first = d.rootIds[0] as Id;
    d = applyIntent(d, ids, { type: "addNext", source: { blockId: first } }).diagram;
    const result = applyIntent(d, ids, { type: "group", blockIds: [...d.rootIds] });
    expect(result.diagram.rootIds).toEqual([result.expand]);
    expect(getBlock(result.diagram, result.expand as Id).childIds).toEqual(d.rootIds);
  });

  it("成果の渡し先を決め、外す", () => {
    const ids = createSequentialIdGenerator();
    let d = createDiagram(ids);
    const block = d.rootIds[0] as Id;
    d = applyIntent(d, ids, { type: "setActorByName", blockId: block, name: "取引先" }).diagram;
    d = applyIntent(d, ids, { type: "addOutcome", blockId: block }).diagram;
    const outcomeId = getBlock(d, block).outcomes[0]?.id as Id;
    const actorId = d.actorOrder[0] as Id;
    d = applyIntent(d, ids, { type: "setOutcomeRecipient", outcomeId, actorId }).diagram;
    expect(getBlock(d, block).outcomes[0]?.recipientActorId).toBe(actorId);
    d = applyIntent(d, ids, { type: "setOutcomeRecipient", outcomeId, actorId: null }).diagram;
    expect(getBlock(d, block).outcomes[0]?.recipientActorId).toBeNull();
  });
});

describe("identiconCells", () => {
  it("同じ ID からは同じ模様になり、左右対称で、何も塗られないことはない", () => {
    const patterns = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const cells = identiconCells(`actor-${i}`);
      expect(cells).toHaveLength(25);
      expect(cells).toEqual(identiconCells(`actor-${i}`));
      expect(cells.some(Boolean)).toBe(true);
      for (let row = 0; row < 5; row++) {
        expect(cells[row * 5]).toBe(cells[row * 5 + 4]);
        expect(cells[row * 5 + 1]).toBe(cells[row * 5 + 3]);
      }
      patterns.add(cells.map((on) => (on ? "1" : "0")).join(""));
    }
    // 似た ID でも、ほとんどが別の模様になる
    expect(patterns.size).toBeGreaterThan(190);
  });
});
