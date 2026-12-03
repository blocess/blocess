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

/**
 * Neumorphism の色。styles.module.css の --blc-* と合わせる。
 * 光は左上から当たる: 浮き出るもの (ブロック) は左上に明るい影・右下に暗い影、くぼむもの (枠、レーン、パス) はその逆を内側に置く。
 */
const THEME = {
  base: "#e0e5ec",
  light: "rgba(255, 255, 255, 0.75)",
  shade: "rgba(163, 177, 198, 0.65)",
  /** 枠のくぼみの内側。地よりわずかに暗くして、入れ子の深さが分かるようにする */
  well: "rgba(163, 177, 198, 0.12)",
  /** パスと矢印。影でぼやけた枠の中でも行き先を追えるよう、はっきりした濃い色にする */
  edge: "#3a4454",
  accent: "#2f5fd0",
  accentGlow: "rgba(47, 95, 208, 0.45)",
};
const CORNER = 8;
/** パスの溝の幅 */
const GROOVE_WIDTH = 4;
/** 溝の重ね方。左上にずらした暗い線と右下にずらした明るい線が縁になり、その上に底を重ねる。 */
const GROOVE = [
  { offset: -1, width: GROOVE_WIDTH, color: "rgba(120, 136, 160, 0.9)" },
  { offset: 1, width: GROOVE_WIDTH, color: "rgba(255, 255, 255, 0.95)" },
  { offset: 0, width: GROOVE_WIDTH, color: "#c3ccd9" },
  // 底の左上寄りを暗く、右下寄りを明るくして、深さを出す
  { offset: -0.75, width: GROOVE_WIDTH - 2.5, color: "rgba(120, 136, 160, 0.45)" },
  { offset: 0.75, width: GROOVE_WIDTH - 2.5, color: "rgba(224, 229, 236, 0.9)" },
] as const;
/** ブロックの角の丸み (styles.module.css の .card と合わせる) */
const CARD_RADIUS = 8;
const FRAME_RADIUS = 12;
/** ブロックの影のずれと、ぼかし */
const RAISE = 5;
const RAISE_BLUR = 10;

/**
 * canvas の影のずれとぼかしは、transform の影響を受けない (画面の pixel で決まる)。
 * 図の拡大率に合わせて、ここで掛け直す。
 */
function setShadow(ctx: CanvasRenderingContext2D, pixelScale: number, color: string, offset: number, blur: number): void {
  ctx.shadowColor = color;
  ctx.shadowOffsetX = offset * pixelScale;
  ctx.shadowOffsetY = offset * pixelScale;
  ctx.shadowBlur = blur * pixelScale;
}

function clearShadow(ctx: CanvasRenderingContext2D): void {
  ctx.shadowColor = "transparent";
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.shadowBlur = 0;
}

/** 浮き出た面 (凸)。地と同じ色で塗り、左上に明るい影、右下に暗い影を落とす。 */
function paintRaised(ctx: CanvasRenderingContext2D, pixelScale: number, box: Box, radius: number): void {
  ctx.fillStyle = THEME.base;
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.width, box.height, radius);
  setShadow(ctx, pixelScale, THEME.light, -RAISE, RAISE_BLUR);
  ctx.fill();
  setShadow(ctx, pixelScale, THEME.shade, RAISE, RAISE_BLUR);
  ctx.fill();
  clearShadow(ctx);
  ctx.fill();
}

/** くぼんだ面 (凹)。内側の左上に暗い影、右下に明るい影を落とす。 */
function paintSunken(ctx: CanvasRenderingContext2D, pixelScale: number, box: Box, radius: number, depth: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.width, box.height, radius);
  ctx.clip();
  ctx.fillStyle = THEME.well;
  ctx.fillRect(box.x, box.y, box.width, box.height);
  // 面の外側を塗り、その影だけを内側に落とす (塗った部分そのものは clip の外なので見えない)
  const pad = depth * 6;
  ctx.fillStyle = THEME.base;
  ctx.beginPath();
  ctx.rect(box.x - pad, box.y - pad, box.width + pad * 2, box.height + pad * 2);
  ctx.roundRect(box.x, box.y, box.width, box.height, radius);
  setShadow(ctx, pixelScale, THEME.shade, depth, depth * 2);
  ctx.fill("evenodd");
  setShadow(ctx, pixelScale, THEME.light, -depth, depth * 2);
  ctx.fill("evenodd");
  ctx.restore();
}
/** 矢印の三角の長さ */
const ARROW_LENGTH = 8;

/** レーン (登場人物ごとの行) の地。1 行おきに浅くくぼませる。見出しは HTML で作り、ブロックと同じように描く。 */
function paintLanes(ctx: CanvasRenderingContext2D, pixelScale: number, layout: LayoutResult, elements: Map<string, HTMLElement>): void {
  (layout.lanes ?? []).forEach((lane, index) => {
    if (index % 2 === 0) paintSunken(ctx, pixelScale, { x: 0, y: lane.y + 4, width: layout.width, height: lane.height - 8 }, 14, 3);
    const label = elements.get(laneNodeId(lane.actorId));
    if (label) ctx.drawElementImage(label, 12, lane.y + 12, label.offsetWidth, label.offsetHeight);
  });
}

/** パスの線の道筋。線は三角の底辺で止める (三角と重ねない)。 */
function tracePolyline(ctx: CanvasRenderingContext2D, points: Point[]): void {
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
  const before = points.at(-2) ?? first;
  const baseX = last.x - ARROW_LENGTH;
  if (before.x <= baseX) ctx.lineTo(baseX, last.y);
}

/** 矢印の三角 (到着側は必ず左から右へ入る)。 */
function fillArrowHead(ctx: CanvasRenderingContext2D, points: Point[]): void {
  const last = points.at(-1);
  if (!last) return;
  const baseX = last.x - ARROW_LENGTH;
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

  // 影のずれとぼかしに掛ける倍率 (図の座標 → 画面の pixel)
  const pixelScale = dpr * view.scale;

  paintLanes(ctx, pixelScale, layout, elements);

  // 枠 (親が先に並んでいるので、外側から順に塗られる)。ブロックをまとめる入れ物として、くぼませる。
  for (const node of layout.nodes) {
    if (node.kind !== "frame") continue;
    paintSunken(ctx, pixelScale, boxes.get(node.id) as Box, FRAME_RADIUS, 4);
    // 選択中の枠は、縁に差し色を足す
    if (elements.get(node.id)?.dataset.selected !== undefined) {
      const box = boxes.get(node.id) as Box;
      ctx.beginPath();
      ctx.roundRect(box.x, box.y, box.width, box.height, FRAME_RADIUS);
      ctx.strokeStyle = THEME.accent;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  // ブロックの面。パスより先に描く (あとに描くと、影が矢印の先を覆って薄く見せてしまう)。
  for (const node of layout.nodes) {
    const el = elements.get(node.id);
    const box = boxes.get(node.id) as Box & { alpha: number };
    if (!el || node.kind === "frame") continue;
    ctx.globalAlpha = box.alpha;
    // ブロックは地から浮き出させる。HTML の box-shadow は要素の外が描かれないので、影はここで描く。
    const face = { x: box.x, y: box.y, width: el.offsetWidth, height: el.offsetHeight };
    paintRaised(ctx, pixelScale, face, CARD_RADIUS);
    // 選択中のブロックは、縁を差し色で光らせる
    if (el.dataset.selected !== undefined) {
      ctx.beginPath();
      ctx.roundRect(face.x, face.y, face.width, face.height, CARD_RADIUS);
      setShadow(ctx, pixelScale, THEME.accentGlow, 0, 8);
      ctx.strokeStyle = THEME.accent;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      clearShadow(ctx);
    }
  }
  ctx.globalAlpha = 1;

  // パス。地に刻んだ溝として描く: 溝の左上の縁に暗い影、右下の縁に明るい光を置き、底を地より暗くする。
  // 線はすべて同じ重ね方で縁 → 底の順に描くので、交差でも溝がつながる。
  // 動きの途中は最終の位置に薄く描き、終わりに向けて濃くする。
  ctx.globalAlpha = eased ** 3;
  ctx.lineCap = "butt";
  ctx.lineJoin = "round";
  for (const pass of GROOVE) {
    ctx.save();
    ctx.translate(pass.offset, pass.offset);
    ctx.lineWidth = pass.width;
    ctx.strokeStyle = pass.color;
    for (const edge of layout.edges) {
      ctx.setLineDash(edge.bundled ? [8, 5] : []);
      tracePolyline(ctx, edge.points);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.setLineDash([]);
  ctx.fillStyle = THEME.edge;
  for (const edge of layout.edges) fillArrowHead(ctx, edge.points);
  ctx.strokeStyle = THEME.edge;
  ctx.lineWidth = 1.5;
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
