import { describe, expect, test } from "vitest";
import {
  CoreError,
  applyCommands,
  createDiagram,
  createSequentialIdGenerator,
  describeDiagram,
  validateDiagram,
  type Diagram,
  type Id,
} from "../src/index.ts";

function start() {
  const ids = createSequentialIdGenerator();
  const diagram = createDiagram(ids, "請求書発行");
  return { ids, diagram, first: diagram.rootIds[0] as Id };
}

function expectError(run: () => unknown, code: string, pattern?: RegExp) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError);
    expect((error as CoreError).code).toBe(code);
    if (pattern) expect((error as CoreError).message).toMatch(pattern);
    return;
  }
  throw new Error(`${code} の例外が投げられませんでした`);
}

describe("applyCommands", () => {
  test("ブロックを足し、as で付けた名前をあとの命令で使える", () => {
    const { ids, diagram, first } = start();
    const { diagram: d, results } = applyCommands(diagram, ids, [
      { type: "update_block", blockId: first, name: "雛形の準備", actor: "経理チーム", what: "雛形を用意する" },
      { type: "add_trigger", blockId: first, kind: "schedule", text: "月に一度" },
      { type: "add_block", afterBlockId: first, outcomeText: "雛形を共有する", name: "入力と提出", actor: "営業担当者", as: "submit" },
      { type: "add_outcome", blockId: "$submit", text: "請求書を送る", recipient: "取引先", as: "sent" },
      { type: "add_block", fromOutcomeId: "$sent", name: "入金を確認する", actor: "経理チーム" },
    ]);
    expect(validateDiagram(d)).toEqual([]);
    expect(results).toHaveLength(5);
    const submit = results[2]?.blockId as Id;
    expect(d.blocks[submit]).toMatchObject({ name: "入力と提出" });
    expect(d.blocks[first]?.outcomes[0]?.text).toBe("雛形を共有する");
    expect(d.rootIds).toHaveLength(3);
    // 名前で指定した登場人物は 1 回だけ登録される
    expect(Object.values(d.actors).map((actor) => actor.name)).toEqual(["経理チーム", "営業担当者", "取引先"]);
    // 渡した図は変わらない
    expect(diagram.rootIds).toHaveLength(1);
  });

  test("まとめる、つなぐ、束ねるを命令で行える", () => {
    const { ids, diagram, first } = start();
    const { diagram: d, results } = applyCommands(diagram, ids, [
      { type: "add_outcome", blockId: first, text: "見積書", as: "quote" },
      { type: "add_block", fromOutcomeId: "$quote", name: "契約する", as: "contract" },
      { type: "add_block", afterBlockId: first, outcomeText: "与信の結果", name: "与信を確認する", as: "credit" },
      { type: "add_outcome", blockId: "$credit", text: "承認", as: "approved" },
      { type: "connect", outcomeId: "$approved", targetBlockId: "$contract", as: "second" },
      { type: "group_blocks", blockIds: [first, "$credit"], name: "事前の確認", as: "parent" },
    ]);
    expect(validateDiagram(d)).toEqual([]);
    const contract = results[1]?.blockId as Id;
    const triggers = d.blocks[contract]?.triggers.map((trigger) => trigger.id) as Id[];
    expect(triggers).toHaveLength(2);
    const bundled = applyCommands(d, ids, [{ type: "bundle_triggers", blockId: contract, triggerIds: triggers }]).diagram;
    expect(bundled.blocks[contract]?.triggers).toHaveLength(1);
    expect(d.blocks[results[5]?.parentBlockId as Id]).toMatchObject({ name: "事前の確認" });
  });

  test("途中で失敗したら全体を失敗にし、何番目の命令かを伝える", () => {
    const { ids, diagram, first } = start();
    expectError(
      () =>
        applyCommands(diagram, ids, [
          { type: "update_block", blockId: first, name: "準備" },
          { type: "update_block", blockId: "missing", name: "x" },
        ]),
      "block-not-found",
      /^命令 2 \(update_block\)/,
    );
  });

  test("形の違う命令を断る", () => {
    const { ids, diagram, first } = start();
    const run = (commands: unknown) => () => applyCommands(diagram, ids, commands);
    expectError(run([]), "invalid-value");
    expectError(run("x"), "invalid-value");
    expectError(run([{ type: "explode" }]), "invalid-value", /type は/);
    expectError(run([{ type: "update_block", blockId: 1 }]), "invalid-value", /blockId は文字列/);
    expectError(run([{ type: "update_block", blockId: "$nobody", name: "x" }]), "invalid-value", /\$nobody/);
    expectError(run([{ type: "add_block" }]), "invalid-value", /どちらか一方/);
    expectError(run([{ type: "update_block", blockId: first, actor: "甲", actorId: "a" }]), "invalid-value", /どちらか一方/);
    expectError(run([{ type: "update_block", blockId: first, duration: { value: 1, unit: "year" } }]), "invalid-value");
    expectError(run([{ type: "remove_block", blockId: first, as: "x" }]), "last-block");
    expectError(run([{ type: "update_block", blockId: first, name: "x", as: "x" }]), "invalid-value", /as を付けられません/);
  });

  test("文の先頭の $ は置き換えない (置き換えるのは ID の欄だけ)", () => {
    const { ids, diagram, first } = start();
    const d = applyCommands(diagram, ids, [{ type: "update_block", blockId: first, what: "$100 を支払う" }]).diagram;
    expect(d.blocks[first]?.what).toBe("$100 を支払う");
  });
});

describe("describeDiagram", () => {
  test("入れ子を木にし、未入力の欄を省き、つながりの相手を添える", () => {
    const { ids, diagram, first } = start();
    const d: Diagram = applyCommands(diagram, ids, [
      { type: "update_block", blockId: first, name: "準備", actor: "経理チーム", duration: { value: 30, unit: "minute" } },
      { type: "add_block", afterBlockId: first, outcomeText: "雛形", name: "提出", as: "submit" },
      { type: "group_blocks", blockIds: [first, "$submit"], name: "請求書発行業務" },
    ]).diagram;
    const outline = describeDiagram(d);
    expect(outline.name).toBe("請求書発行");
    expect(outline.actors).toEqual([{ id: expect.any(String), name: "経理チーム", kind: "internal" }]);
    expect(outline.blocks).toHaveLength(1);
    const [parent] = outline.blocks;
    expect(parent).toMatchObject({ name: "請求書発行業務" });
    expect(parent?.what).toBeUndefined();
    const [prepare, submit] = parent?.children ?? [];
    expect(prepare).toMatchObject({ name: "準備", actor: { name: "経理チーム" }, duration: { value: 30, unit: "minute" } });
    expect(prepare?.note).toBeUndefined();
    expect(submit?.triggers).toEqual([
      { id: expect.any(String), kind: "outcome", waitsFor: [{ outcomeId: prepare?.outcomes?.[0]?.id, blockId: first, text: "雛形" }] },
    ]);
    expect(outline.findings.some((finding) => finding.kind === "no-actor")).toBe(true);
  });
});
