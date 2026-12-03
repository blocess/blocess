import { describe, expect, it } from "vitest";
import {
  addNextBlock,
  addOutcome,
  connect,
  createDiagram,
  createSequentialIdGenerator,
  addActor,
  decompose,
  getBlock,
  group,
  updateBlock,
  type Diagram,
  type Id,
} from "@blocess/core";
import { layoutLanes, layoutNested, type LayoutNode, type LayoutResult } from "../src/index.ts";

/** n 個のブロックを 1 本の鎖につないだ図。 */
function chain(n: number) {
  const ids = createSequentialIdGenerator();
  let diagram = createDiagram(ids);
  const blocks = [diagram.rootIds[0] as Id];
  for (let i = 1; i < n; i++) {
    const r = addNextBlock(diagram, ids, { blockId: blocks.at(-1) as Id });
    diagram = r.diagram;
    blocks.push(r.blockId);
  }
  return { ids, diagram, blocks };
}

const run = (diagram: Diagram, expanded: Id[] = []): LayoutResult =>
  layoutNested({ diagram, expanded: new Set(expanded), sizes: new Map() });

const node = (result: LayoutResult, id: Id): LayoutNode => {
  const found = result.nodes.find((n) => n.id === id);
  if (!found) throw new Error(`node ${id} がありません`);
  return found;
};

const overlaps = (a: LayoutNode, b: LayoutNode): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** 同じ親を持つ node 同士が重ならず、子が親の枠に収まり、全体が結果の大きさに収まること。 */
function expectSound(result: LayoutResult): void {
  for (const a of result.nodes) {
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.y).toBeGreaterThanOrEqual(0);
    expect(a.x + a.width).toBeLessThanOrEqual(result.width + 1e-6);
    expect(a.y + a.height).toBeLessThanOrEqual(result.height + 1e-6);
    for (const b of result.nodes) {
      if (a.id < b.id && a.parentId === b.parentId) expect(overlaps(a, b), `${a.id} と ${b.id}`).toBe(false);
    }
    if (a.parentId !== null) {
      const p = node(result, a.parentId);
      expect(a.x >= p.x && a.y >= p.y && a.x + a.width <= p.x + p.width && a.y + a.height <= p.y + p.height).toBe(true);
    }
  }
}

describe("入れ子表示の配置", () => {
  it("ブロック 1 つの図は、その大きさがそのまま全体になる", () => {
    const { diagram, blocks } = chain(1);
    const result = run(diagram);
    expect(result).toMatchObject({ width: 240, height: 120, edges: [] });
    expect(node(result, blocks[0] as Id)).toMatchObject({ kind: "card", x: 0, y: 0, parentId: null, depth: 0 });
  });

  it("つながったブロックは左から右へ並び、パスは右端から左端へ引かれる", () => {
    const { diagram, blocks } = chain(2);
    const result = run(diagram);
    const [a, b] = [node(result, blocks[0] as Id), node(result, blocks[1] as Id)];
    expect(b.x).toBeGreaterThan(a.x + a.width);
    expect(b.y).toBe(a.y);
    const points = result.edges[0]?.points ?? [];
    expect(points[0]).toEqual({ x: a.x + a.width, y: a.y + a.height / 2 });
    expect(points.at(-1)).toEqual({ x: b.x, y: b.y + b.height / 2 });
  });

  it("長い鎖は折り返して正方形に近づける。読む順 (上の段から、左から右) は流れの順と一致する", () => {
    const { diagram, blocks } = chain(16);
    const result = run(diagram);
    expectSound(result);
    const ratio = result.width / result.height;
    expect(ratio).toBeGreaterThan(0.6);
    expect(ratio).toBeLessThan(1.7);
    const reading = [...result.nodes].sort((a, b) => a.y - b.y || a.x - b.x).map((n) => n.id);
    expect(reading).toEqual(blocks);
  });

  it("つながりのないブロックも折り返して並べる", () => {
    const ids = createSequentialIdGenerator();
    let diagram = createDiagram(ids);
    for (let i = 0; i < 8; i++) {
      const r = addNextBlock(diagram, ids, { blockId: diagram.rootIds[0] as Id });
      diagram = r.diagram;
    }
    // 最初のブロックから 8 本に分岐: 同じ列に縦に積まれる
    const fan = run(diagram);
    expectSound(fan);
    expect(new Set(fan.nodes.slice(1).map((n) => n.x)).size).toBe(1);

    // パスをすべて外すと、9 個が並び順のまま折り返される
    for (const id of diagram.rootIds) {
      diagram = { ...diagram, blocks: { ...diagram.blocks, [id]: { ...getBlock(diagram, id), triggers: [] } } };
    }
    const loose = run(diagram);
    expectSound(loose);
    expect(loose.edges).toEqual([]);
    expect(loose.width / loose.height).toBeGreaterThan(0.6);
    expect(loose.width / loose.height).toBeLessThan(1.7);
  });

  it("並行するブロックは同じ列に縦に積む", () => {
    const { ids, diagram, blocks } = chain(2);
    const r = addNextBlock(diagram, ids, { blockId: blocks[0] as Id });
    const result = run(r.diagram);
    expectSound(result);
    const [b, c] = [node(result, blocks[1] as Id), node(result, r.blockId)];
    expect(b.x).toBe(c.x);
    expect(b.y).not.toBe(c.y);
  });

  it("戻りのパスがあっても配置は変わらず、パスは通路を回る", () => {
    const { ids, diagram, blocks } = chain(3);
    const before = run(diagram);
    const rejected = addOutcome(diagram, ids, blocks[2] as Id, { text: "差し戻された" });
    const looped = connect(rejected.diagram, ids, rejected.outcomeId, blocks[0] as Id).diagram;
    const after = run(looped);
    expect(after.nodes).toEqual(before.nodes);
    const back = after.edges.find((e) => e.toBlockId === blocks[0]);
    expect(back?.points).toHaveLength(6);
  });

  it("閉じた親は 1 枚のカードになり、中のパスは隠れ、外とのパスは親につながる", () => {
    const { ids, diagram, blocks } = chain(4);
    const g = group(diagram, ids, [blocks[1] as Id, blocks[2] as Id], "請求");
    const result = run(g.diagram);
    expectSound(result);
    expect(result.nodes.map((n) => n.id)).toEqual([blocks[0], g.parentId, blocks[3]]);
    expect(result.edges.map((e) => [e.fromNodeId, e.toNodeId])).toEqual([
      [blocks[0], g.parentId],
      [g.parentId, blocks[3]],
    ]);
    expect(result.edges[0]).toMatchObject({ fromBlockId: blocks[0], toBlockId: blocks[1] });
  });

  it("開いた親は枠になり、子がその中に並び、パスは子まで伸びる", () => {
    const { ids, diagram, blocks } = chain(4);
    const g = group(diagram, ids, [blocks[1] as Id, blocks[2] as Id], "請求");
    const result = run(g.diagram, [g.parentId]);
    expectSound(result);
    expect(node(result, g.parentId)).toMatchObject({ kind: "frame", depth: 0 });
    expect(node(result, blocks[1] as Id)).toMatchObject({ kind: "card", parentId: g.parentId, depth: 1 });
    expect(result.nodes.map((n) => n.id)).toEqual([blocks[0], g.parentId, blocks[1], blocks[2], blocks[3]]);
    expect(result.edges.map((e) => [e.fromNodeId, e.toNodeId])).toEqual([
      [blocks[0], blocks[1]],
      [blocks[1], blocks[2]],
      [blocks[2], blocks[3]],
    ]);
    // 最上位の node は、読む順 (上の段から、左から右) が流れの順と一致する
    const top = result.nodes.filter((n) => n.parentId === null).sort((a, b) => a.y - b.y || a.x - b.x);
    expect(top.map((n) => n.id)).toEqual([blocks[0], g.parentId, blocks[3]]);
  });

  it("段数を重ねても、重ならず枠に収まる", () => {
    const { ids, diagram: base, blocks } = chain(6);
    let diagram = base;
    const expanded: Id[] = [];
    let target = blocks[2] as Id;
    for (let depth = 0; depth < 3; depth++) {
      const d = decompose(diagram, ids, target);
      expanded.push(target);
      const next = addNextBlock(d.diagram, ids, { blockId: d.childId });
      diagram = next.diagram;
      target = next.blockId;
    }
    const result = run(diagram, expanded);
    expectSound(result);
    expect(Math.max(...result.nodes.map((n) => n.depth))).toBe(3);
  });

  it("実測の大きさを使う。同じ入力からは同じ結果になる", () => {
    const { diagram, blocks } = chain(5);
    const sizes = new Map(blocks.map((id, i) => [id, { width: 240, height: 100 + i * 37 }]));
    const input = { diagram, expanded: new Set<Id>(), sizes };
    const result = layoutNested(input);
    expectSound(result);
    expect(node(result, blocks[3] as Id).height).toBe(211);
    expect(layoutNested(input)).toEqual(result);
  });

  it("目標の縦横比を変えられる", () => {
    const { diagram } = chain(16);
    const wide = layoutNested({ diagram, expanded: new Set(), sizes: new Map(), options: { aspectRatio: 4 } });
    expect(wide.width / wide.height).toBeGreaterThan(2);
  });
});

describe("レーン表示の配置", () => {
  /** 4 個の鎖。担当者は 甲 → 乙 → 甲 → 未設定。登場人物の並びは 甲、乙、丙 (丙は使わない)。 */
  function setup() {
    const { ids, diagram: base, blocks } = chain(4);
    let diagram = base;
    const actor = (name: string): Id => {
      const r = addActor(diagram, ids, { name, kind: "internal" });
      diagram = r.diagram;
      return r.actorId;
    };
    const [a, b] = [actor("甲"), actor("乙"), actor("丙")];
    diagram = updateBlock(diagram, blocks[0] as Id, { actorId: a as Id });
    diagram = updateBlock(diagram, blocks[1] as Id, { actorId: b as Id });
    diagram = updateBlock(diagram, blocks[2] as Id, { actorId: a as Id });
    return { ids, diagram, blocks, a: a as Id, b: b as Id };
  }
  const lanes = (diagram: Diagram, expanded: Id[] = []) =>
    layoutLanes({ diagram, expanded: new Set(expanded), sizes: new Map() });
  const laneOfNode = (result: LayoutResult, n: LayoutNode) =>
    result.lanes?.find((lane) => n.y >= lane.y && n.y + n.height <= lane.y + lane.height);

  it("使われている登場人物だけがレーンになり、並び順は登場人物の順、未設定は最後になる", () => {
    const { diagram, a, b } = setup();
    const result = lanes(diagram);
    expect(result.lanes?.map((lane) => lane.actorId)).toEqual([a, b, null]);
    const ys = result.lanes?.map((lane) => lane.y) as number[];
    expect(ys).toEqual([...ys].sort((p, q) => p - q));
  });

  it("ブロックは担当者のレーンに入り、流れの順に左から右へ並ぶ (折り返さない)", () => {
    const { diagram, blocks, a, b } = setup();
    const result = lanes(diagram);
    const nodes = blocks.map((id) => node(result, id));
    expect(nodes.map((n) => laneOfNode(result, n)?.actorId)).toEqual([a, b, a, null]);
    for (let i = 1; i < nodes.length; i++) {
      expect((nodes[i] as LayoutNode).x).toBeGreaterThanOrEqual((nodes[i - 1] as LayoutNode).x + (nodes[i - 1] as LayoutNode).width);
    }
    expect(nodes[0]?.x).toBeGreaterThanOrEqual(result.laneLabelWidth as number);
    expectSound(result);
  });

  it("同じ列で同じレーンに入るブロックは、縦に積んでレーンを高くする", () => {
    const { ids, diagram: base, blocks, a } = setup();
    const outcome = addOutcome(base, ids, blocks[0] as Id, { text: "別の成果" });
    const branch = addNextBlock(outcome.diagram, ids, { outcomeId: outcome.outcomeId });
    const diagram = updateBlock(branch.diagram, branch.blockId, { actorId: a });
    // blocks[1] (乙) と branch (甲) は同じ列。blocks[2] (甲) は次の列。
    const diagram2 = updateBlock(diagram, blocks[1] as Id, { actorId: a });
    const result = lanes(diagram2);
    const [first, second] = [node(result, blocks[1] as Id), node(result, branch.blockId)].sort((p, q) => p.y - q.y) as [LayoutNode, LayoutNode];
    expect(second.x).toBe(first.x);
    expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
    expect(laneOfNode(result, first)?.actorId).toBe(a);
    expect(laneOfNode(result, second)?.actorId).toBe(a);
    expectSound(result);
  });

  it("開いた親は全レーンをまたぐ縦の帯になり、子は帯の中で各自のレーンに入る", () => {
    const { ids, diagram: base, blocks, a, b } = setup();
    const grouped = group(base, ids, [blocks[1] as Id, blocks[2] as Id], "業務");
    const result = lanes(grouped.diagram, [grouped.parentId]);
    const frame = node(result, grouped.parentId);
    expect(frame.kind).toBe("frame");
    expect(frame.y).toBe(0);
    expect(frame.height).toBe(result.height);
    const inner = [node(result, blocks[1] as Id), node(result, blocks[2] as Id)];
    expect(inner.map((n) => laneOfNode(result, n)?.actorId)).toEqual([b, a]);
    for (const n of inner) {
      expect(n.x).toBeGreaterThanOrEqual(frame.x);
      expect(n.x + n.width).toBeLessThanOrEqual(frame.x + frame.width);
    }
    // 帯の外のブロックは、帯と横に重ならない
    for (const id of [blocks[0] as Id, blocks[3] as Id]) {
      const n = node(result, id);
      expect(n.x + n.width <= frame.x || n.x >= frame.x + frame.width).toBe(true);
    }
    expect(result.edges).toHaveLength(3);
  });

  it("閉じた親は、最初に登場する担当者のレーンに置く", () => {
    const { ids, diagram: base, blocks, b } = setup();
    const grouped = group(base, ids, [blocks[1] as Id, blocks[2] as Id], "業務");
    const result = lanes(grouped.diagram);
    expect(laneOfNode(result, node(result, grouped.parentId))?.actorId).toBe(b);
    expect(result.nodes).toHaveLength(3);
  });
});

describe("パスの経路", () => {
  /** どのパスも、カードと枠の見出しの内側を通らないこと。 */
  function expectClear(result: LayoutResult, frameHeader = 32): void {
    const obstacles = result.nodes.map((n) => (n.kind === "card" ? n : { ...n, height: frameHeader }));
    for (const edge of result.edges) {
      for (let i = 1; i < edge.points.length; i++) {
        const p = edge.points[i - 1] as { x: number; y: number };
        const q = edge.points[i] as { x: number; y: number };
        expect(p.x === q.x || p.y === q.y, "直角の折れ線").toBe(true);
        for (const o of obstacles) {
          const hit =
            Math.max(p.x, q.x) > o.x + 0.5 &&
            Math.min(p.x, q.x) < o.x + o.width - 0.5 &&
            Math.max(p.y, q.y) > o.y + 0.5 &&
            Math.min(p.y, q.y) < o.y + o.height - 0.5;
          expect(hit, `${edge.fromNodeId} → ${edge.toNodeId} が ${o.id} を横切る`).toBe(false);
        }
      }
      // 到着側には左から入る
      const last = edge.points.at(-1) as { x: number; y: number };
      const before = edge.points.at(-2) as { x: number; y: number };
      expect(before.y).toBe(last.y);
      expect(before.x).toBeLessThan(last.x);
    }
  }

  /** count 個の鎖を perGroup 個ずつ親でまとめ、最後から最初へ戻るパスを足した図。 */
  function grouped(count: number, perGroup: number) {
    const { ids, diagram: base, blocks } = chain(count);
    let diagram = base;
    const parents: Id[] = [];
    for (let start = 0; start < count; start += perGroup) {
      const r = group(diagram, ids, blocks.slice(start, start + perGroup), "業務");
      diagram = r.diagram;
      parents.push(r.parentId);
    }
    const back = addOutcome(diagram, ids, blocks.at(-1) as Id, { text: "やり直し" });
    diagram = connect(back.diagram, ids, back.outcomeId, blocks[0] as Id).diagram;
    return { ids, diagram, parents, blocks };
  }

  it("入れ子表示: 枠をまたいで折り返すパスも、ブロックと枠の見出しを横切らない", () => {
    const { diagram, parents } = grouped(24, 4);
    for (const expanded of [[], parents, parents.slice(0, 3)]) {
      const result = run(diagram, expanded);
      expect(result.edges.length).toBeGreaterThan(0);
      expectClear(result);
    }
  });

  it("レーン表示: 離れたレーンや戻りのパスも、ブロックと枠の見出しを横切らない", () => {
    const { ids, diagram: base, parents, blocks } = grouped(12, 4);
    let diagram = base;
    const actors: Id[] = [];
    for (const name of ["甲", "乙", "丙"]) {
      const r = addActor(diagram, ids, { name, kind: "internal" });
      diagram = r.diagram;
      actors.push(r.actorId);
    }
    blocks.forEach((id, i) => {
      diagram = updateBlock(diagram, id, { actorId: actors[(i * 2) % 3] as Id });
    });
    for (const expanded of [[], parents]) {
      const result = layoutLanes({ diagram, expanded: new Set(expanded), sizes: new Map() });
      expect(result.edges.length).toBeGreaterThan(0);
      expectClear(result);
    }
  });

  it("両端の高さを渡すと、その高さから出て、その高さに入る", () => {
    const { diagram, blocks } = chain(2);
    const outcomeId = getBlock(diagram, blocks[0] as Id).outcomes[0]?.id as Id;
    const triggerId = getBlock(diagram, blocks[1] as Id).triggers[0]?.id as Id;
    const result = layoutNested({
      diagram,
      expanded: new Set(),
      sizes: new Map(),
      anchors: { outcomes: new Map([[outcomeId, 100]]), triggers: new Map([[triggerId, 30]]) },
    });
    const points = result.edges[0]?.points as { x: number; y: number }[];
    expect(points[0]?.y).toBe(node(result, blocks[0] as Id).y + 100);
    expect(points.at(-1)?.y).toBe(node(result, blocks[1] as Id).y + 30);
    expectClear(result);
  });

  it("別の成果から出たパスが同じ通り道を通るときは、重ならないようにずらす", () => {
    // 甲と乙の成果を、右下の丙と丁がそれぞれ待つ。どちらのパスも同じ列の間を縦に通る。
    const { ids, diagram: base, blocks } = chain(1);
    const a = blocks[0] as Id;
    const first = addOutcome(base, ids, a, { text: "成果 1" });
    const second = addOutcome(first.diagram, ids, a, { text: "成果 2" });
    const c = addNextBlock(second.diagram, ids, { outcomeId: first.outcomeId });
    const d = addNextBlock(c.diagram, ids, { outcomeId: second.outcomeId });
    const result = layoutNested({
      diagram: d.diagram,
      expanded: new Set(),
      sizes: new Map(),
      // 2 本とも同じ高さから出て、縦の区間が同じ線に乗る状況を作る
      anchors: { outcomes: new Map([[first.outcomeId, 20], [second.outcomeId, 40]]), triggers: new Map() },
    });
    expect(result.edges).toHaveLength(2);
    const verticals = result.edges.map((edge) => {
      const points = edge.points;
      const xs: number[] = [];
      for (let i = 1; i < points.length; i++) if (points[i - 1]?.x === points[i]?.x) xs.push(points[i]?.x as number);
      return xs;
    });
    expect(verticals[0]?.length).toBeGreaterThan(0);
    for (const x of verticals[0] as number[]) expect(verticals[1]).not.toContain(x);
    expectClear(result);
  });
});
