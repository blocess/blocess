/** canvas への描画。枠とパスは直接描き、ブロックは HTML-in-Canvas で描く。 */
import type { Diagram } from "@blocess/core";
import type { LayoutResult, Point } from "@blocess/layout";
import { laneNodeId } from "./actor.tsx";

export interface View {
  x: number;
  y: number;
  scale: number;
}

export interface DragLine {
  from: Point;
  to: Point;
}

const COLORS = {
  frameFill: "rgba(60, 80, 120, 0.05)",
  frameStroke: "#9aa5b8",
  edge: "rgba(0, 0, 0, 0.75)",
  label: "#33415c",
  labelBackground: "#d9d9d9",
};
const CORNER = 8;
/** 矢印の三角の長さ */
const ARROW_LENGTH = 8;

/** レーン (登場人物ごとの行) の地。見出しは HTML で作り、ブロックと同じように描く。 */
function paintLanes(ctx: CanvasRenderingContext2D, layout: LayoutResult, elements: Map<string, HTMLElement>): void {
  (layout.lanes ?? []).forEach((lane, index) => {
    ctx.fillStyle = index % 2 === 0 ? "rgba(255, 255, 255, 0.55)" : "rgba(255, 255, 255, 0.15)";
    ctx.fillRect(0, lane.y, layout.width, lane.height);
    ctx.strokeStyle = "#cfd5df";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, lane.y);
    ctx.lineTo(layout.width, lane.y);
    ctx.moveTo(0, lane.y + lane.height);
    ctx.lineTo(layout.width, lane.y + lane.height);
    ctx.stroke();
    const label = elements.get(laneNodeId(lane.actorId));
    if (label) ctx.drawElementImage(label, 12, lane.y + 12, label.offsetWidth, label.offsetHeight);
  });
}

function strokePolyline(ctx: CanvasRenderingContext2D, points: Point[]): void {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return;
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i < points.length - 1; i++) {
    const corner = points[i] as Point;
    const next = points[i + 1] as Point;
    ctx.arcTo(corner.x, corner.y, next.x, next.y, CORNER);
  }
  // 線は三角の底辺で止める。半透明の色なので、三角と重ねるとそこだけ濃く見える
  const before = points.at(-2) ?? first;
  const baseX = last.x - ARROW_LENGTH;
  if (before.x <= baseX) ctx.lineTo(baseX, last.y);
  ctx.stroke();
  // 矢印 (到着側は必ず左から右へ入る)
  ctx.beginPath();
  ctx.moveTo(last.x, last.y);
  ctx.lineTo(baseX, last.y - 4.5);
  ctx.lineTo(baseX, last.y + 4.5);
  ctx.closePath();
  ctx.fill();
}

export interface Box extends Point {
  width: number;
  height: number;
}

/** 配置が変わった直後の動き。from は変わる前に描いていた位置、t は 0 (直後) から 1 (終わり)。 */
export interface Motion {
  from: ReadonlyMap<string, Box>;
  t: number;
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

export function paintDiagram(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  layout: LayoutResult,
  view: View,
  drag: DragLine | null,
  diagram: Diagram,
  motion: Motion | null,
  /** 今回描いた位置を書き込む先。次に配置が変わったときの出発点になる。 */
  shown: Map<string, Box>,
): void {
  const dpr = window.devicePixelRatio;
  ctx.reset();
  ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.x, dpr * view.y);

  const elements = new Map<string, HTMLElement>();
  for (const child of canvas.children) {
    const id = (child as HTMLElement).dataset.nodeId;
    if (id !== undefined) elements.set(id, child as HTMLElement);
  }

  // 動きの途中の位置。前から在った node は前の位置から、新しく現れた node は前から在った祖先の位置から動かす。
  const eased = motion ? 1 - (1 - motion.t) ** 3 : 1;
  const parents = new Map(layout.nodes.map((node) => [node.id, node.parentId]));
  const boxes = new Map<string, Box & { alpha: number }>();
  for (const node of layout.nodes) {
    let from = motion?.from.get(node.id);
    let alpha = 1;
    if (motion && !from) {
      alpha = eased;
      for (let p = node.parentId; p !== null && !from; p = parents.get(p) ?? null) from = motion.from.get(p);
      if (from) from = { x: from.x, y: from.y, width: node.width, height: node.height };
    }
    boxes.set(
      node.id,
      from
        ? {
            x: mix(from.x, node.x, eased),
            y: mix(from.y, node.y, eased),
            width: mix(from.width, node.width, eased),
            height: mix(from.height, node.height, eased),
            alpha,
          }
        : { x: node.x, y: node.y, width: node.width, height: node.height, alpha },
    );
  }
  shown.clear();
  for (const [id, box] of boxes) shown.set(id, box);

  paintLanes(ctx, layout, elements);

  // 枠 (親が先に並んでいるので、外側から順に塗られる)
  ctx.lineWidth = 1;
  for (const node of layout.nodes) {
    if (node.kind !== "frame") continue;
    const box = boxes.get(node.id) as Box;
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, box.width, box.height, 10);
    ctx.fillStyle = COLORS.frameFill;
    ctx.fill();
    ctx.strokeStyle = COLORS.frameStroke;
    ctx.stroke();
  }

  // パス。動きの途中は最終の位置に薄く描き、終わりに向けて濃くする。
  ctx.globalAlpha = eased ** 3;
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COLORS.edge;
  ctx.fillStyle = COLORS.edge;
  for (const edge of layout.edges) {
    ctx.setLineDash(edge.bundled ? [6, 3] : []);
    strokePolyline(ctx, edge.points);
  }
  ctx.globalAlpha = 1;
  ctx.setLineDash([4, 4]);
  if (drag) {
    ctx.beginPath();
    ctx.moveTo(drag.from.x, drag.from.y);
    ctx.lineTo(drag.to.x, drag.to.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // ブロックと枠の見出し。描いた位置が、そのまま click の当たり判定になる。
  for (const node of layout.nodes) {
    const el = elements.get(node.id);
    const box = boxes.get(node.id) as Box & { alpha: number };
    if (!el) continue;
    ctx.globalAlpha = box.alpha;
    ctx.drawElementImage(el, box.x, box.y, el.offsetWidth, el.offsetHeight);
  }
  ctx.globalAlpha = 1;
}
