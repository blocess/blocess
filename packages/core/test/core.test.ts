import { describe, expect, it } from "vitest";
import {
  CoreError,
  addActor,
  addNextBlock,
  addOutcome,
  addResource,
  addTrigger,
  allBlockIds,
  bundleTriggers,
  connect,
  createDiagram,
  createSequentialIdGenerator,
  decompose,
  disconnect,
  duplicateDiagram,
  findFindings,
  getBlock,
  group,
  listLinks,
  moveActor,
  parseDiagram,
  removeActor,
  removeBlock,
  removeOutcome,
  removeTrigger,
  serializeDiagram,
  updateActor,
  summarizeBlock,
  unbundleTrigger,
  ungroup,
  updateBlock,
  updateOutcome,
  updateTrigger,
  validateDiagram,
  type CoreErrorCode,
  type Diagram,
  type Id,
} from "../src/index.ts";

/** 図を凍結して返す。操作が引数を書き換えたら例外になる。構造の検査も同時に行う。 */
function ok<T>(value: T): T {
  const freeze = (v: unknown): void => {
    if (typeof v !== "object" || v === null || Object.isFrozen(v)) return;
    Object.freeze(v);
    Object.values(v).forEach(freeze);
  };
  const diagram = (value as { diagram?: Diagram }).diagram ?? (value as Diagram);
  expect(validateDiagram(diagram)).toEqual([]);
  freeze(value);
  return value;
}

function expectError(fn: () => unknown, code: CoreErrorCode): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CoreError);
    expect((error as CoreError).code).toBe(code);
    return;
  }
  throw new Error(`${code} の例外が投げられませんでした`);
}

/**
 * 例の「請求書発行業務」。
 * 作成 (経理チーム) --雛形を共有--> 提出 (営業担当者) --> 取引先へ送付
 */
function invoiceFlow() {
  const ids = createSequentialIdGenerator();
  let d = ok(createDiagram(ids, "請求書発行"));
  const draft = d.rootIds[0] as Id;
  const team = ok(addActor(d, ids, { name: "経理チーム", kind: "internal" }));
  const staff = ok(addActor(team.diagram, ids, { name: "営業担当者", kind: "internal" }));
  const client = ok(addActor(staff.diagram, ids, { name: "取引先", kind: "external" }));
  d = client.diagram;
  d = ok(updateBlock(d, draft, { actorId: team.actorId, what: "雛形をダウンロードして共通の内容を記載する" }));
  d = ok(addTrigger(d, ids, draft, { kind: "schedule", text: "数ヶ月に一度" })).diagram;
  const shared = ok(addOutcome(d, ids, draft, { text: "記載済みの雛形を営業担当者に共有する" }));
  const next = ok(addNextBlock(shared.diagram, ids, { outcomeId: shared.outcomeId }));
  d = ok(updateBlock(next.diagram, next.blockId, { actorId: staff.actorId, what: "日付などを入力して提出する" }));
  const submitted = ok(
    addOutcome(d, ids, next.blockId, { text: "メールで取引先に請求書を送る", recipientActorId: client.actorId }),
  );
  return {
    ids,
    diagram: submitted.diagram,
    draft,
    submit: next.blockId,
    sharedOutcome: shared.outcomeId,
    submittedOutcome: submitted.outcomeId,
    team: team.actorId,
    staff: staff.actorId,
    client: client.actorId,
  };
}

describe("図の作成", () => {
  it("空のブロック 1 つから始まる", () => {
    const d = ok(createDiagram(createSequentialIdGenerator(), "事業A"));
    expect(d.rootIds).toHaveLength(1);
    const block = getBlock(d, d.rootIds[0] as Id);
    expect(block).toMatchObject({ parentId: null, childIds: [], what: "", triggers: [], outcomes: [] });
  });

  it("同じ操作からは同じ図ができる", () => {
    expect(invoiceFlow().diagram).toEqual(invoiceFlow().diagram);
  });
});

describe("ブロックの追加と接続", () => {
  it("成果の + で、パスでつながった次のブロックができる", () => {
    const f = invoiceFlow();
    expect(f.diagram.rootIds).toEqual([f.draft, f.submit]);
    expect(listLinks(f.diagram)).toEqual([
      expect.objectContaining({
        outcomeId: f.sharedOutcome,
        fromBlockId: f.draft,
        toBlockId: f.submit,
        bundled: false,
      }),
    ]);
  });

  it("成果が未入力のブロックでは、空の成果を作ってからつなぐ", () => {
    const ids = createSequentialIdGenerator();
    const d = ok(createDiagram(ids));
    const first = d.rootIds[0] as Id;
    const r = ok(addNextBlock(d, ids, { blockId: first }));
    expect(getBlock(r.diagram, first).outcomes).toEqual([
      { id: r.outcomeId, text: "", recipientActorId: null },
    ]);
    expect(listLinks(r.diagram)).toHaveLength(1);
  });

  it("新しいブロックは元のブロックの直後に入る", () => {
    const f = invoiceFlow();
    const r = ok(addNextBlock(f.diagram, f.ids, { blockId: f.draft }));
    expect(r.diagram.rootIds).toEqual([f.draft, r.blockId, f.submit]);
  });

  it("既存のブロックにつなげる (戻り)。重複と自分自身への接続は拒否する", () => {
    const f = invoiceFlow();
    const rejected = ok(addOutcome(f.diagram, f.ids, f.submit, { text: "差し戻された" }));
    const r = ok(connect(rejected.diagram, f.ids, rejected.outcomeId, f.draft));
    expect(listLinks(r.diagram)).toHaveLength(2);
    expectError(() => connect(r.diagram, f.ids, rejected.outcomeId, f.draft), "already-connected");
    expectError(() => connect(r.diagram, f.ids, rejected.outcomeId, f.submit), "self-link");
  });

  it("パスを消すと「いつ」も消える", () => {
    const f = invoiceFlow();
    const trigger = getBlock(f.diagram, f.submit).triggers[0];
    const d = ok(disconnect(f.diagram, f.submit, trigger?.id as Id, f.sharedOutcome));
    expect(getBlock(d, f.submit).triggers).toEqual([]);
    expect(listLinks(d)).toEqual([]);
  });

  it("パスに条件を書ける。定期の「いつ」には条件を書けない", () => {
    const f = invoiceFlow();
    const linkTrigger = getBlock(f.diagram, f.submit).triggers[0]?.id as Id;
    const d = ok(updateTrigger(f.diagram, f.submit, linkTrigger, { condition: "共有から3日後" }));
    expect(listLinks(d)[0]?.condition).toBe("共有から3日後");
    const schedule = getBlock(f.diagram, f.draft).triggers[0]?.id as Id;
    expectError(() => updateTrigger(f.diagram, f.draft, schedule, { condition: "x" }), "invalid-value");
    const changed = ok(updateTrigger(f.diagram, f.draft, schedule, { kind: "external", text: "変更通知" }));
    expect(getBlock(changed, f.draft).triggers[0]).toMatchObject({ kind: "external", text: "変更通知" });
    expect(getBlock(ok(removeTrigger(changed, f.draft, schedule)), f.draft).triggers).toEqual([]);
  });

  it("複数のパスを「すべてそろったら」に束ね、解ける", () => {
    const f = invoiceFlow();
    const other = ok(addNextBlock(f.diagram, f.ids, { blockId: f.draft }));
    const o2 = ok(addOutcome(other.diagram, f.ids, other.blockId, { text: "確認済み" }));
    const linked = ok(connect(o2.diagram, f.ids, o2.outcomeId, f.submit));
    const [t1, t2] = getBlock(linked.diagram, f.submit).triggers.map((t) => t.id) as [Id, Id];
    const bundled = ok(bundleTriggers(linked.diagram, f.submit, [t1, t2]));
    expect(getBlock(bundled, f.submit).triggers).toEqual([
      { id: t1, kind: "outcome", outcomeIds: [f.sharedOutcome, o2.outcomeId], condition: "" },
    ]);
    expect(listLinks(bundled).filter((l) => l.toBlockId === f.submit).every((l) => l.bundled)).toBe(true);
    const split = ok(unbundleTrigger(bundled, f.ids, f.submit, t1));
    expect(getBlock(split, f.submit).triggers.map((t) => t.kind === "outcome" && t.outcomeIds)).toEqual([
      [f.sharedOutcome],
      [o2.outcomeId],
    ]);
    expectError(() => bundleTriggers(linked.diagram, f.submit, [t1]), "invalid-selection");
  });
});

describe("削除", () => {
  it("成果を消すと、参照していた「いつ」は未設定として残る", () => {
    const f = invoiceFlow();
    const d = ok(removeOutcome(f.diagram, f.sharedOutcome));
    expect(getBlock(d, f.submit).triggers).toEqual([
      expect.objectContaining({ kind: "outcome", outcomeIds: [] }),
    ]);
    expect(findFindings(d)).toContainEqual(expect.objectContaining({ kind: "unset-trigger", blockId: f.submit }));
  });

  it("ブロックを消すと子孫も消え、参照は未設定に戻る", () => {
    const f = invoiceFlow();
    const g = ok(group(f.diagram, f.ids, [f.draft], "準備"));
    const d = ok(removeBlock(g.diagram, g.parentId));
    expect(allBlockIds(d)).toEqual([f.submit]);
    expect(getBlock(d, f.submit).triggers[0]).toMatchObject({ outcomeIds: [] });
  });

  it("最後の 1 ブロックは消せない", () => {
    const d = ok(createDiagram(createSequentialIdGenerator()));
    expectError(() => removeBlock(d, d.rootIds[0] as Id), "last-block");
  });

  it("登場人物を消すと、担当者と渡し先が未設定に戻る", () => {
    const f = invoiceFlow();
    const d = ok(removeActor(ok(removeActor(f.diagram, f.client)), f.staff));
    expect(getBlock(d, f.submit).actorId).toBeNull();
    expect(getBlock(d, f.submit).outcomes[0]?.recipientActorId).toBeNull();
    expect(d.actorOrder).toEqual([f.team]);
  });
});

describe("入れ子", () => {
  it("分解: 内容とパスが最初の子に移り、親には名前だけが残る", () => {
    const f = invoiceFlow();
    const r = ok(decompose(f.diagram, f.ids, f.submit));
    const parent = getBlock(r.diagram, f.submit);
    const child = getBlock(r.diagram, r.childId);
    expect(parent).toMatchObject({
      name: "日付などを入力して提出する",
      childIds: [r.childId],
      triggers: [],
      outcomes: [],
      actorId: null,
      what: "",
    });
    expect(child).toMatchObject({ parentId: f.submit, actorId: f.staff, what: "日付などを入力して提出する" });
    expect(listLinks(r.diagram)).toEqual([
      expect.objectContaining({ fromBlockId: f.draft, toBlockId: r.childId }),
    ]);
  });

  it("親には成果・「いつ」・担当者を持たせられず、つなぎ先にもできない", () => {
    const f = invoiceFlow();
    const r = ok(decompose(f.diagram, f.ids, f.submit));
    expectError(() => addOutcome(r.diagram, f.ids, f.submit), "not-a-leaf");
    expectError(() => addTrigger(r.diagram, f.ids, f.submit, { kind: "schedule" }), "not-a-leaf");
    expectError(() => updateBlock(r.diagram, f.submit, { actorId: f.team }), "not-a-leaf");
    expectError(() => decompose(r.diagram, f.ids, f.submit), "not-a-leaf");
    const extra = ok(addOutcome(r.diagram, f.ids, f.draft));
    expectError(() => connect(extra.diagram, f.ids, extra.outcomeId, f.submit), "not-a-leaf");
    expect(getBlock(ok(updateBlock(r.diagram, f.submit, { name: "提出" })), f.submit).name).toBe("提出");
  });

  it("親の中の + は同じ親の中に、after を渡すと親の外に続きを作る", () => {
    const f = invoiceFlow();
    const r = ok(decompose(f.diagram, f.ids, f.submit));
    const inside = ok(addNextBlock(r.diagram, f.ids, { outcomeId: f.submittedOutcome }));
    expect(getBlock(inside.diagram, f.submit).childIds).toEqual([r.childId, inside.blockId]);
    const outside = ok(addNextBlock(r.diagram, f.ids, { outcomeId: f.submittedOutcome }, { after: f.submit }));
    expect(outside.diagram.rootIds).toEqual([f.draft, f.submit, outside.blockId]);
    expect(listLinks(outside.diagram)).toContainEqual(
      expect.objectContaining({ fromBlockId: r.childId, toBlockId: outside.blockId }),
    );
  });

  it("まとめる → 解除 でブロックとパスが保たれる (離れたブロックは隣に寄る)", () => {
    const f = invoiceFlow();
    const tail = ok(addNextBlock(f.diagram, f.ids, { outcomeId: f.submittedOutcome }));
    const g = ok(group(tail.diagram, f.ids, [tail.blockId, f.draft], "請求書発行業務"));
    expect(g.diagram.rootIds).toEqual([g.parentId, f.submit]);
    expect(getBlock(g.diagram, g.parentId).childIds).toEqual([f.draft, tail.blockId]);
    expect(listLinks(g.diagram)).toEqual(expect.arrayContaining(listLinks(tail.diagram)));
    expect(listLinks(g.diagram)).toHaveLength(2);
    const back = ok(ungroup(g.diagram, g.parentId));
    expect(back.rootIds).toEqual([f.draft, tail.blockId, f.submit]);
    expect(back.blocks).toEqual(tail.diagram.blocks);
  });

  it("階層の違うブロックはまとめられない。末端は解除できない", () => {
    const f = invoiceFlow();
    const r = ok(decompose(f.diagram, f.ids, f.submit));
    expectError(() => group(r.diagram, f.ids, [f.draft, r.childId]), "invalid-selection");
    expectError(() => group(r.diagram, f.ids, []), "invalid-selection");
    expectError(() => ungroup(r.diagram, f.draft), "not-a-parent");
  });

  it("段数は自由に重ねられる", () => {
    const f = invoiceFlow();
    let d = f.diagram;
    let id = f.submit;
    for (let depth = 0; depth < 5; depth++) {
      const r = ok(decompose(d, f.ids, id));
      d = r.diagram;
      id = r.childId;
    }
    expect(allBlockIds(d)).toHaveLength(7);
    expect(listLinks(d)[0]?.toBlockId).toBe(id);
  });
});

describe("親の自動要約", () => {
  it("関係者、外から入る「いつ」、外へ出る成果、合計を子から導出する", () => {
    const f = invoiceFlow();
    let d = ok(updateBlock(f.diagram, f.draft, { duration: { value: 30, unit: "minute" }, cost: 1000 }));
    d = ok(updateBlock(d, f.submit, { duration: { value: 1, unit: "day" }, waitTime: { value: 1, unit: "day" } }));
    const g = ok(group(d, f.ids, [f.draft, f.submit], "請求書発行業務"));
    const summary = summarizeBlock(g.diagram, g.parentId);
    expect(summary.actorIds).toEqual([f.team, f.staff]);
    expect(summary.incoming.map((i) => [i.blockId, i.trigger.kind])).toEqual([[f.draft, "schedule"]]);
    expect(summary.outgoing.map((o) => o.outcome.id)).toEqual([f.submittedOutcome]);
    expect(summary.totals).toEqual({ durationMinutes: 30 + 8 * 60, waitMinutes: 24 * 60, cost: 1000 });
  });

  it("枠の中と外の両方で使われる成果は、外へ出る成果に含める", () => {
    const f = invoiceFlow();
    const g = ok(group(f.diagram, f.ids, [f.draft, f.submit], "請求"));
    const outside = ok(addNextBlock(g.diagram, f.ids, { outcomeId: f.sharedOutcome }, { after: g.parentId }));
    const summary = summarizeBlock(outside.diagram, g.parentId);
    expect(summary.outgoing.map((o) => o.outcome.id)).toEqual([f.sharedOutcome, f.submittedOutcome]);
    expect(summarizeBlock(outside.diagram, outside.blockId).incoming).toHaveLength(1);
  });

  it("入力がなければ合計は null", () => {
    const f = invoiceFlow();
    expect(summarizeBlock(f.diagram, f.draft).totals).toEqual({
      durationMinutes: null,
      waitMinutes: null,
      cost: null,
    });
  });
});

describe("ボトルネック候補", () => {
  it("入力の抜けと行き止まりを検出する", () => {
    const f = invoiceFlow();
    const tail = ok(addNextBlock(f.diagram, f.ids, { outcomeId: f.submittedOutcome }));
    const end = ok(addOutcome(tail.diagram, f.ids, tail.blockId, { text: "受理された" }));
    const d = ok(updateBlock(end.diagram, f.draft, { issue: "属人化している" }));
    expect(findFindings(d)).toEqual([
      { kind: "issue", blockId: f.draft },
      { kind: "no-actor", blockId: tail.blockId },
      { kind: "dead-end-outcome", blockId: tail.blockId, outcomeId: end.outcomeId },
    ]);
  });

  it("渡し先のある成果は行き止まりにしない。「いつ」がないブロックを検出する", () => {
    const f = invoiceFlow();
    expect(findFindings(f.diagram)).toEqual([]);
    const schedule = getBlock(f.diagram, f.draft).triggers[0]?.id as Id;
    expect(findFindings(ok(removeTrigger(f.diagram, f.draft, schedule)))).toEqual([
      { kind: "no-trigger", blockId: f.draft },
    ]);
  });

  it("待ちの多い成果、受け渡しの多い親、条件付きのつながり、名前のない親を検出する", () => {
    const f = invoiceFlow();
    let d = f.diagram;
    for (let i = 0; i < 2; i++) {
      const r = ok(addNextBlock(d, f.ids, { outcomeId: f.sharedOutcome }));
      d = ok(updateBlock(r.diagram, r.blockId, { actorId: f.staff }));
    }
    const linkTrigger = getBlock(d, f.submit).triggers[0]?.id as Id;
    d = ok(updateTrigger(d, f.submit, linkTrigger, { condition: "6ヶ月後" }));
    const g = ok(group(d, f.ids, d.rootIds));
    const kinds = findFindings(g.diagram).map((x) => x.kind);
    expect(kinds).toContain("parent-name-missing");
    expect(findFindings(g.diagram)).toContainEqual({ kind: "handoffs", blockId: g.parentId, count: 3 });
    expect(findFindings(g.diagram)).toContainEqual({
      kind: "fan-out",
      blockId: f.draft,
      outcomeId: f.sharedOutcome,
      count: 3,
    });
    expect(kinds).toContain("delayed-link");
  });
});

describe("登場人物と項目", () => {
  it("同じ名前の登場人物は登録できない", () => {
    const f = invoiceFlow();
    expectError(() => addActor(f.diagram, f.ids, { name: " 取引先 ", kind: "external" }), "actor-name-duplicate");
    expectError(() => addActor(f.diagram, f.ids, { name: "  ", kind: "system" }), "invalid-value");
  });

  it("レーンの並び順を変えられる", () => {
    const f = invoiceFlow();
    expect(ok(moveActor(f.diagram, f.client, 0)).actorOrder).toEqual([f.client, f.team, f.staff]);
    expectError(() => moveActor(f.diagram, f.client, 3), "invalid-value");
  });

  it("存在しない登場人物や負の値は拒否する", () => {
    const f = invoiceFlow();
    expectError(() => updateBlock(f.diagram, f.draft, { actorId: "none" }), "actor-not-found");
    expectError(() => updateBlock(f.diagram, f.draft, { cost: -1 }), "invalid-value");
    expectError(() => updateBlock(f.diagram, f.draft, { duration: { value: -1, unit: "hour" } }), "invalid-value");
    expectError(() => updateOutcome(f.diagram, f.sharedOutcome, { recipientActorId: "none" }), "actor-not-found");
    expectError(() => updateBlock(f.diagram, "none", { name: "x" }), "block-not-found");
  });

  it("渡し先を外せる。道具・資料を足せる", () => {
    const f = invoiceFlow();
    const d = ok(updateOutcome(f.diagram, f.submittedOutcome, { recipientActorId: null }));
    expect(getBlock(d, f.submit).outcomes[0]?.recipientActorId).toBeNull();
    const r = ok(addResource(d, f.ids, f.draft, { name: "取引先のホームページ", url: "https://example.com" }));
    expect(getBlock(r.diagram, f.draft).resources).toEqual([
      { id: r.resourceId, name: "取引先のホームページ", url: "https://example.com" },
    ]);
  });
});

describe("複製と JSON", () => {
  it("複製は ID をすべて振り直し、構造を保つ", () => {
    const f = invoiceFlow();
    const g = ok(group(f.diagram, f.ids, [f.draft, f.submit], "請求"));
    const copy = ok(duplicateDiagram(g.diagram, createSequentialIdGenerator("copy"), "改善案"));
    expect(copy.name).toBe("改善案");
    const oldIds = new Set([...Object.keys(g.diagram.blocks), ...g.diagram.actorOrder]);
    expect([...Object.keys(copy.blocks), ...copy.actorOrder].some((id) => oldIds.has(id))).toBe(false);
    expect(listLinks(copy)).toHaveLength(1);
    expect(summarizeBlock(copy, copy.rootIds[0] as Id).actorIds).toEqual(copy.actorOrder.slice(0, 2));
    expect(allBlockIds(copy).map((id) => getBlock(copy, id).what)).toEqual(
      allBlockIds(g.diagram).map((id) => getBlock(g.diagram, id).what),
    );
  });

  it("書き出した JSON を読み込むと同じ図になる", () => {
    const f = invoiceFlow();
    expect(parseDiagram(serializeDiagram(f.diagram))).toEqual(f.diagram);
  });

  it("壊れた JSON は読み込まない", () => {
    const f = invoiceFlow();
    const clone = (): Diagram => JSON.parse(serializeDiagram(f.diagram)) as Diagram;
    expectError(() => parseDiagram("{"), "invalid-format");
    expectError(() => parseDiagram({ ...clone(), formatVersion: 2 }), "invalid-format");
    expectError(() => parseDiagram({ ...clone(), extra: 1 }), "invalid-format");

    const dangling = clone();
    (getBlock(dangling, f.submit).triggers[0] as { outcomeIds: Id[] }).outcomeIds = ["none"];
    expectError(() => parseDiagram(dangling), "invalid-format");

    const cyclic = clone();
    getBlock(cyclic, f.draft).childIds = [f.draft];
    expectError(() => parseDiagram(cyclic), "invalid-format");

    const orphan = clone();
    orphan.rootIds = [f.draft];
    expect(validateDiagram(orphan).map((p) => p.code)).toContain("unreachable-block");
  });
});

describe("登場人物のアイコン", () => {
  it("追加した登場人物は、アイコンが未設定で始まり、後から設定と解除ができる", () => {
    const ids = createSequentialIdGenerator();
    const added = addActor(createDiagram(ids), ids, { name: "取引先", kind: "external" });
    const id = added.actorId;
    expect(added.diagram.actors[id]).toMatchObject({ icon: null });
    let d = updateActor(added.diagram, id, { icon: { type: "emoji", value: "🏢" } });
    expect(d.actors[id]).toMatchObject({ icon: { type: "emoji", value: "🏢" }, name: "取引先" });
    d = updateActor(d, id, { icon: { type: "symbol", name: "support_agent" } });
    expect(d.actors[id]?.icon).toEqual({ type: "symbol", name: "support_agent" });
    d = updateActor(d, id, { icon: null });
    expect(d.actors[id]).toMatchObject({ icon: null });
    expect(parseDiagram(serializeDiagram(d))).toEqual(d);
  });

  it("正しくないアイコンは断る", () => {
    const ids = createSequentialIdGenerator();
    const { diagram, actorId } = addActor(createDiagram(ids), ids, { name: "取引先", kind: "external" });
    const invalid = (patch: Parameters<typeof updateActor>[2]) => {
      try {
        updateActor(diagram, actorId, patch);
      } catch (error) {
        return (error as CoreError).code;
      }
      return "ok";
    };
    expect(invalid({ icon: { type: "emoji", value: " " } })).toBe("invalid-value");
    expect(invalid({ icon: { type: "symbol", name: "Not A Name" } })).toBe("invalid-value");
    expect(invalid({ icon: { type: "image", url: "https://example.com/a.png" } })).toBe("invalid-value");
    expect(invalid({ icon: { type: "image", url: `data:image/png;base64,${"A".repeat(200_000)}` } })).toBe("invalid-value");
    expect(invalid({ icon: { type: "image", url: "data:image/png;base64,AAAA" } })).toBe("ok");
  });

  it("アイコンを持たない以前の形の図も、廃止した色の指定を持つ図も読み込める", () => {
    const ids = createSequentialIdGenerator();
    const { diagram, actorId } = addActor(createDiagram(ids), ids, { name: "取引先", kind: "external" });
    const old = JSON.parse(serializeDiagram(diagram)) as { actors: Record<string, Record<string, unknown>> };
    delete old.actors[actorId]?.icon;
    expect(parseDiagram(old)).toEqual(diagram);
    Object.assign(old.actors[actorId] as object, { color: "#c0713a" });
    expect(parseDiagram(old)).toEqual(diagram);
  });

  it("読み込みでも、操作のときと同じ検査をする (外部の画像 URL や長すぎる画像を断る)", () => {
    const ids = createSequentialIdGenerator();
    const { diagram, actorId } = addActor(createDiagram(ids), ids, { name: "取引先", kind: "external" });
    const withIcon = (icon: unknown) => {
      const raw = JSON.parse(serializeDiagram(diagram)) as { actors: Record<string, Record<string, unknown>> };
      Object.assign(raw.actors[actorId] as object, { icon });
      return raw;
    };
    expectError(() => parseDiagram(withIcon({ type: "image", url: "https://example.com/pixel.png" })), "invalid-format");
    expectError(() => parseDiagram(withIcon({ type: "image", url: "data:image/svg+xml;base64,AAAA" })), "invalid-format");
    expectError(() => parseDiagram(withIcon({ type: "image", url: `data:image/png;base64,${"A".repeat(200_000)}` })), "invalid-format");
    expectError(() => parseDiagram(withIcon({ type: "image", url: 'data:image/png;base64,AAAA" onerror="x' })), "invalid-format");
    expectError(() => parseDiagram(withIcon({ type: "symbol", name: "<b>x</b>" })), "invalid-format");
    expectError(() => parseDiagram(withIcon({ type: "emoji", value: "" })), "invalid-format");
    expect(parseDiagram(withIcon({ type: "image", url: "data:image/png;base64,AAAA" })).actors[actorId]?.icon).toEqual({
      type: "image",
      url: "data:image/png;base64,AAAA",
    });
  });
});
