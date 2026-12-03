/**
 * 入れ子表示の配置計算。
 * 図・開閉の状態・各カードの実測の大きさを受け取り、位置とパスの経路を返す純粋な関数。
 * 同じ入力からは必ず同じ結果を返す。
 */
import { routeAround, separateOverlaps, type Rect } from "./route.ts";
import { ancestorIds, getBlock, isLeaf, listLinks, summarizeBlock, type Diagram, type Id } from "@blocess/core";

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface LayoutOptions {
  /** 列と列の間隔 */
  gapX: number;
  /** 同じ列の中での上下の間隔 */
  gapY: number;
  /** 折り返した段と段の間隔 */
  bandGap: number;
  /** 枠の内側の余白 */
  framePadding: number;
  /** 枠の上部 (名前を出す帯) の高さ */
  frameHeader: number;
  /** 実測の大きさが渡されなかったカードの大きさ */
  defaultSize: Size;
  /** 目標とする縦横の比 (幅 / 高さ)。1 で正方形。 */
  aspectRatio: number;
  /** パスがブロックと枠の見出しから離れる距離。ブロック同士の最小の間隔 (gapY) の半分以下にする。 */
  edgeMargin: number;
  /** 折り返すときに 1 段に置く列の最小数。1 列ずつの折り返し (縦一列) を避ける。 */
  minColumnsPerBand: number;
  /** レーン表示: 左端の、登場人物の名前を出す帯の幅 */
  laneLabelWidth: number;
  /** レーン表示: レーンの上下の余白 */
  lanePadding: number;
  /** レーン表示: 枠の下端を、内側の枠ほど上げる幅 */
  frameFooter: number;
}

export const DEFAULT_LAYOUT_OPTIONS: LayoutOptions = {
  gapX: 48,
  gapY: 24,
  bandGap: 48,
  framePadding: 24,
  frameHeader: 32,
  defaultSize: { width: 240, height: 120 },
  aspectRatio: 1,
  edgeMargin: 12,
  minColumnsPerBand: 2,
  laneLabelWidth: 136,
  lanePadding: 20,
  frameFooter: 8,
};

export interface LayoutInput {
  diagram: Diagram;
  /** 開いている親ブロックの ID */
  expanded: ReadonlySet<Id>;
  /** カード (末端のブロックと、閉じた親) の実測の大きさ */
  sizes: ReadonlyMap<Id, Size>;
  /**
   * パスの両端の高さ。成果・「いつ」の行の中央が、それを表示しているカードの上端からどれだけ下にあるか。
   * 無いものは、カードの高さの中央を使う。
   */
  anchors?: {
    outcomes: ReadonlyMap<Id, number>;
    triggers: ReadonlyMap<Id, number>;
  };
  options?: Partial<LayoutOptions>;
}

export interface LayoutNode extends Size, Point {
  id: Id;
  /** card: 末端のブロックか閉じた親。frame: 開いた親の枠。 */
  kind: "card" | "frame";
  /** 表示上の親 (開いた枠) の ID。最上位なら null。 */
  parentId: Id | null;
  depth: number;
}

export interface LayoutEdge {
  outcomeId: Id;
  triggerId: Id;
  /** データ上の両端 (末端のブロック) */
  fromBlockId: Id;
  toBlockId: Id;
  /** 表示上の両端。閉じた親の中にある場合は、その親になる。 */
  fromNodeId: Id;
  toNodeId: Id;
  condition: string;
  bundled: boolean;
  /** 角を持つ折れ線。先頭が出発側の右端、末尾が到着側の左端。 */
  points: Point[];
}

/** レーン表示の 1 行。登場人物 1 人分で、図の左端から右端まで続く。 */
export interface LayoutLane {
  /** 担当者が未設定のブロックを置くレーンは null */
  actorId: Id | null;
  y: number;
  height: number;
}

export interface LayoutResult extends Size {
  /** 親が子より先に並ぶ (描画順) */
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  /** レーン表示のときだけ入る。上から順。 */
  lanes?: LayoutLane[];
  /** レーン表示のときだけ入る。登場人物の名前を出す帯の幅。 */
  laneLabelWidth?: number;
}

interface Arrangement extends Size {
  positions: Map<Id, Point>;
}

const ROOT = Symbol("root");
type ContainerKey = Id | typeof ROOT;

/** 2 つの表示に共通の準備: 見えている node とパス、階層ごとの列の順番。 */
function prepare(input: LayoutInput) {
  const { diagram, expanded, sizes } = input;
  const o: LayoutOptions = { ...DEFAULT_LAYOUT_OPTIONS, ...input.options };
  const isFrame = (id: Id): boolean => !isLeaf(getBlock(diagram, id)) && expanded.has(id);

  /** 根から見える範囲までの経路。最後の要素が、そのブロックを表示している node。 */
  const visibleChain = (blockId: Id): Id[] => {
    const chain: Id[] = [];
    for (const id of [blockId, ...ancestorIds(diagram, blockId)].reverse()) {
      chain.push(id);
      if (!isFrame(id)) break;
    }
    return chain;
  };

  // 見えているパスと、それが順番を決める階層 (両端が分かれる枠) を求める
  const containerEdges = new Map<ContainerKey, [Id, Id][]>();
  const visibleLinks: Omit<LayoutEdge, "points">[] = [];
  for (const link of listLinks(diagram)) {
    const from = visibleChain(link.fromBlockId);
    const to = visibleChain(link.toBlockId);
    const fromNodeId = from.at(-1) as Id;
    const toNodeId = to.at(-1) as Id;
    if (fromNodeId === toNodeId) continue;
    let i = 0;
    while (from[i] === to[i]) i++;
    const key: ContainerKey = i === 0 ? ROOT : (from[i - 1] as Id);
    const list = containerEdges.get(key) ?? [];
    list.push([from[i] as Id, to[i] as Id]);
    containerEdges.set(key, list);
    visibleLinks.push({ ...link, fromNodeId, toNodeId });
  }

  /** 1 つの階層の子を、流れの順に列へ分ける。 */
  const columnsOf = (children: Id[], key: ContainerKey): Id[][] => {
    const index = new Map(children.map((id, i) => [id, i]));
    const order = (a: Id, b: Id): number => (index.get(a) as number) - (index.get(b) as number);
    const out = new Map<Id, Id[]>(children.map((id) => [id, []]));
    const group = new Map<Id, Id>(children.map((id) => [id, id]));
    const find = (id: Id): Id => {
      let root = id;
      while (group.get(root) !== root) root = group.get(root) as Id;
      return root;
    };
    for (const [from, to] of containerEdges.get(key) ?? []) {
      const targets = out.get(from) as Id[];
      if (!targets.includes(to)) targets.push(to);
      const [a, b] = [find(from), find(to)].sort(order) as [Id, Id];
      group.set(b, a); // 並び順の早いほうを代表にする
    }
    for (const targets of out.values()) targets.sort(order);

    // 戻りのパスを除き、流れの順に列を決める (最も長い経路の長さが列の番号)
    const state = new Map<Id, "active" | "done">();
    const sorted: Id[] = [];
    const forward = new Map<Id, Id[]>(children.map((id) => [id, []]));
    const visit = (id: Id): void => {
      state.set(id, "active");
      for (const next of out.get(id) as Id[]) {
        if (state.get(next) === "active") continue; // 戻りのパス
        (forward.get(id) as Id[]).push(next);
        if (!state.has(next)) visit(next);
      }
      state.set(id, "done");
      sorted.unshift(id);
    };
    for (const id of children) if (!state.has(id)) visit(id);
    const layer = new Map<Id, number>(children.map((id) => [id, 0]));
    for (const id of sorted) {
      for (const next of forward.get(id) as Id[]) {
        layer.set(next, Math.max(layer.get(next) as number, (layer.get(id) as number) + 1));
      }
    }

    // つながったまとまりごとに列を作り、まとまりは並び順に左から右へ続ける
    const columns: Id[][] = [];
    const offsets = new Map<Id, number>();
    for (const id of children) {
      const root = find(id);
      if (!offsets.has(root)) {
        offsets.set(root, columns.length);
        const depth = Math.max(...children.filter((c) => find(c) === root).map((c) => layer.get(c) as number));
        for (let i = 0; i <= depth; i++) columns.push([]);
      }
      (columns[(offsets.get(root) as number) + (layer.get(id) as number)] as Id[]).push(id);
    }
    return columns;
  };

  return { o, isFrame, visibleLinks, columnsOf };
}

export function layoutNested(input: LayoutInput): LayoutResult {
  const { diagram, sizes } = input;
  const { o, isFrame, visibleLinks, columnsOf } = prepare(input);

  const arrangements = new Map<ContainerKey, Arrangement>();
  const measured = new Map<Id, Size>();

  const measure = (id: Id): Size => {
    let size = measured.get(id);
    if (size) return size;
    if (isFrame(id)) {
      const inner = arrange(getBlock(diagram, id).childIds, id);
      size = {
        width: inner.width + o.framePadding * 2,
        height: inner.height + o.framePadding * 2 + o.frameHeader,
      };
    } else {
      size = sizes.get(id) ?? o.defaultSize;
    }
    measured.set(id, size);
    return size;
  };

  /** 1 つの階層の子を並べる。 */
  const arrange = (children: Id[], key: ContainerKey): Arrangement => {
    const columns = columnsOf(children, key);
    const columnSizes = columns.map((column) => ({
      width: Math.max(...column.map((id) => measure(id).width)),
      height: column.reduce((sum, id) => sum + measure(id).height, 0) + o.gapY * (column.length - 1),
    }));

    // 目標の縦横比にいちばん近くなる折り返し位置を選ぶ (同点なら折り返しの少ないほう)
    const bandsFor = (perBand: number): { width: number; height: number }[] => {
      const bands = [];
      for (let start = 0; start < columnSizes.length; start += perBand) {
        const slice = columnSizes.slice(start, start + perBand);
        bands.push({
          width: slice.reduce((sum, c) => sum + c.width, 0) + o.gapX * (slice.length - 1),
          height: Math.max(...slice.map((c) => c.height)),
        });
      }
      return bands;
    };
    let best = { perBand: columns.length, score: Infinity, width: 0, height: 0 };
    const minPerBand = Math.max(1, Math.min(columns.length, o.minColumnsPerBand));
    for (let perBand = columns.length; perBand >= minPerBand; perBand--) {
      const bands = bandsFor(perBand);
      const width = Math.max(...bands.map((b) => b.width));
      const height = bands.reduce((sum, b) => sum + b.height, 0) + o.bandGap * (bands.length - 1);
      const score = Math.abs(Math.log(width / height / o.aspectRatio));
      if (score < best.score - 1e-9) best = { perBand, score, width, height };
    }

    const positions = new Map<Id, Point>();
    const bands = bandsFor(best.perBand);
    let bandY = 0;
    bands.forEach((band, bandIndex) => {
      let x = 0;
      for (let c = bandIndex * best.perBand; c < Math.min(columns.length, (bandIndex + 1) * best.perBand); c++) {
        let y = bandY;
        for (const id of columns[c] as Id[]) {
          positions.set(id, { x, y });
          y += measure(id).height + o.gapY;
        }
        x += (columnSizes[c] as Size).width + o.gapX;
      }
      bandY += band.height + o.bandGap;
    });
    const arrangement = { width: best.width, height: best.height, positions };
    arrangements.set(key, arrangement);
    return arrangement;
  };

  const root = arrange(diagram.rootIds, ROOT);

  // 絶対座標に直す
  const nodes: LayoutNode[] = [];
  const byId = new Map<Id, LayoutNode>();
  const place = (id: Id, x: number, y: number, parentId: Id | null, depth: number): void => {
    const frame = isFrame(id);
    const node: LayoutNode = { id, kind: frame ? "frame" : "card", parentId, depth, x, y, ...measure(id) };
    nodes.push(node);
    byId.set(id, node);
    if (!frame) return;
    const inner = arrangements.get(id) as Arrangement;
    for (const childId of getBlock(diagram, id).childIds) {
      const p = inner.positions.get(childId) as Point;
      place(childId, x + o.framePadding + p.x, y + o.frameHeader + o.framePadding + p.y, id, depth + 1);
    }
  };
  for (const id of diagram.rootIds) {
    const p = root.positions.get(id) as Point;
    place(id, p.x, p.y, null, 0);
  }

  const edges = routeEdges(input, nodes, visibleLinks, o);
  return { width: root.width, height: root.height, nodes, edges };
}

/** すべてのパスの経路を決める。カードと、枠の見出しの帯を避ける。 */
function routeEdges(
  input: LayoutInput,
  nodes: LayoutNode[],
  links: Omit<LayoutEdge, "points">[],
  o: LayoutOptions,
): LayoutEdge[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const obstacles: Rect[] = nodes.map((node) =>
    node.kind === "card" ? node : { x: node.x, y: node.y, width: node.width, height: o.frameHeader },
  );
  const paths = links.map((link) => {
    const a = byId.get(link.fromNodeId) as LayoutNode;
    const b = byId.get(link.toNodeId) as LayoutNode;
    const start = { x: a.x + a.width, y: a.y + (input.anchors?.outcomes.get(link.outcomeId) ?? a.height / 2) };
    const end = { x: b.x, y: b.y + (input.anchors?.triggers.get(link.triggerId) ?? b.height / 2) };
    return routeAround(start, end, obstacles, o.edgeMargin) ?? fallbackRoute(start, end, a, b, o.edgeMargin);
  });
  separateOverlaps(
    paths,
    links.map((link) => link.outcomeId),
  );
  return links.map((link, index) => ({ ...link, points: paths[index] as Point[] }));
}

/** 避ける経路が見つからなかったときの経路。出発側と到着側の下を回る。 */
function fallbackRoute(start: Point, end: Point, a: LayoutNode, b: LayoutNode, margin: number): Point[] {
  const channelY = Math.max(a.y + a.height, b.y + b.height) + margin;
  return [
    start,
    { x: start.x + margin, y: start.y },
    { x: start.x + margin, y: channelY },
    { x: end.x - margin, y: channelY },
    { x: end.x - margin, y: end.y },
    end,
  ];
}

/**
 * レーン表示の配置計算。
 * 登場人物ごとに横の行 (レーン) を作り、流れの順に左から右へ並べる。折り返さないので横に長くなる。
 * 開いた親は、すべてのレーンをまたぐ縦の帯になる。閉じた親は、最初に登場する担当者のレーンに置く。
 */
export function layoutLanes(input: LayoutInput): LayoutResult {
  const { diagram, sizes } = input;
  const { o, isFrame, visibleLinks, columnsOf } = prepare(input);
  const sizeOf = (id: Id): Size => sizes.get(id) ?? o.defaultSize;
  const laneOf = (id: Id): Id | null => {
    const block = getBlock(diagram, id);
    return isLeaf(block) ? block.actorId : (summarizeBlock(diagram, id).actorIds[0] ?? null);
  };

  // 横方向: 列ごとに、カードは 1 列にまとめ、開いた親は 1 つずつ別の列にする (帯どうしが重ならないように)
  interface Slot {
    x: number;
    cards: { id: Id; parentId: Id | null; depth: number }[];
  }
  interface Band {
    id: Id;
    parentId: Id | null;
    depth: number;
    x: number;
    width: number;
  }
  const slots: Slot[] = [];
  const bands: Band[] = [];
  /** entries: 描画順 (親が先) を保つための並び */
  const order: ({ kind: "frame"; band: Band } | { kind: "card"; id: Id })[] = [];
  const placeContainer = (children: Id[], key: Id | typeof ROOT, x0: number, depth: number): number => {
    const parentId = key === ROOT ? null : key;
    let x = x0;
    for (const column of columnsOf(children, key)) {
      const cards = column.filter((id) => !isFrame(id));
      let cardsPlaced = false;
      for (const id of column) {
        if (isFrame(id)) {
          const band: Band = { id, parentId, depth, x, width: 0 };
          bands.push(band);
          order.push({ kind: "frame", band });
          const inner = placeContainer(getBlock(diagram, id).childIds, id, x + o.framePadding, depth + 1);
          band.width = inner + o.framePadding * 2;
          x += band.width + o.gapX;
        } else if (!cardsPlaced) {
          cardsPlaced = true;
          slots.push({ x, cards: cards.map((card) => ({ id: card, parentId, depth })) });
          for (const card of cards) order.push({ kind: "card", id: card });
          x += Math.max(...cards.map((card) => sizeOf(card).width)) + o.gapX;
        }
      }
    }
    return x - o.gapX - x0;
  };
  const contentX = o.laneLabelWidth + o.framePadding;
  const contentWidth = placeContainer(diagram.rootIds, ROOT, contentX, 0);
  const width = contentX + contentWidth + o.framePadding;

  // 縦方向: 使われているレーンだけを、登場人物の並び順で積む。未設定は最後。
  const used = new Set<Id | null>(slots.flatMap((slot) => slot.cards.map((card) => laneOf(card.id))));
  const laneKeys: (Id | null)[] = [...diagram.actorOrder.filter((id) => used.has(id)), ...(used.has(null) ? [null] : [])];
  const frameLevels = bands.length === 0 ? 0 : Math.max(...bands.map((band) => band.depth)) + 1;
  const stackHeight = (ids: Id[]): number =>
    ids.reduce((sum, id) => sum + sizeOf(id).height, 0) + o.gapY * Math.max(0, ids.length - 1);
  const lanes: LayoutLane[] = [];
  const cardNodes = new Map<Id, LayoutNode>();
  let y = frameLevels * o.frameHeader;
  for (const actorId of laneKeys) {
    let tallest = 0;
    for (const slot of slots) {
      const inLane = slot.cards.filter((card) => laneOf(card.id) === actorId);
      tallest = Math.max(tallest, stackHeight(inLane.map((card) => card.id)));
      let cardY = y + o.lanePadding;
      for (const card of inLane) {
        const size = sizeOf(card.id);
        cardNodes.set(card.id, { id: card.id, kind: "card", parentId: card.parentId, depth: card.depth, x: slot.x, y: cardY, ...size });
        cardY += size.height + o.gapY;
      }
    }
    const height = tallest + o.lanePadding * 2;
    lanes.push({ actorId, y, height });
    y += height;
  }
  const height = y + frameLevels * o.frameFooter;

  const nodes: LayoutNode[] = order.map((entry) => {
    if (entry.kind === "card") return cardNodes.get(entry.id) as LayoutNode;
    const { band } = entry;
    const top = band.depth * o.frameHeader;
    return {
      id: band.id,
      kind: "frame",
      parentId: band.parentId,
      depth: band.depth,
      x: band.x,
      y: top,
      width: band.width,
      height: height - band.depth * o.frameFooter - top,
    };
  });
  const edges = routeEdges(input, nodes, visibleLinks, o);
  return { width, height, nodes, edges, lanes, laneLabelWidth: o.laneLabelWidth };
}
