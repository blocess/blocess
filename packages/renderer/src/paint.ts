/** canvas への描画。枠とパスは直接描き、ブロックは HTML-in-Canvas で描く。 */
import type { Diagram } from "@blocess/core";
import type { LayoutResult, Point } from "@blocess/layout";
import { laneNodeId } from "./actor.tsx";
import { renderGrooves, type GrooveStyle } from "./groove.ts";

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
 * 光は左上から当たる: 浮き出るもの (ブロック) は左上に明るい影・右下に暗い影、くぼむもの (枠、レーン) はその逆を内側に置く。
 * パスの溝は、shader (groove.ts) が描く。
 */
const THEME = {
  base: "#e0e5ec",
  light: "rgba(255, 255, 255, 0.75)",
  shade: "rgba(163, 177, 198, 0.65)",
  /** 枠のくぼみの内側。地よりわずかに暗くして、入れ子の深さが分かるようにする */
  well: "rgba(163, 177, 198, 0.12)",
  /** 引きずっている間の点線と、shader が使えないときのパス */
  edge: "rgba(0, 0, 0, 0.75)",
  accent: "#2f5fd0",
  accentGlow: "rgba(47, 95, 208, 0.45)",
};
const CORNER = 8;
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
const ARROW_LENGTH = 12;
/** 矢印の三角の、底辺の半分 */
const ARROW_HALF_HEIGHT = 7;

/** レーン (登場人物ごとの行) の地。1 行おきに浅くくぼませる。見出しは HTML で作り、ブロックと同じように描く。 */
function paintLanes(ctx: CanvasRenderingContext2D, pixelScale: number, layout: LayoutResult, elements: Map<string, HTMLElement>): void {
  (layout.lanes ?? []).forEach((lane, index) => {
    if (index % 2 === 0) paintSunken(ctx, pixelScale, { x: 0, y: lane.y + 4, width: layout.width, height: lane.height - 8 }, 14, 3);
    const label = elements.get(laneNodeId(lane.actorId));
    if (label) ctx.drawElementImage(label, 12, lane.y + 12, label.offsetWidth, label.offsetHeight);
  });
}

/**
 * パスの道筋を、短い線分の並びに直す。曲がり角は半径 CORNER の円弧で丸める。
 * 線の終わりは、矢印の三角につなげる。
 */
function flattenPolyline(points: Point[]): Point[] {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return [];
  const out: Point[] = [first];
  for (let i = 1; i < points.length - 1; i++) {
    const previous = out.at(-1) as Point;
    const corner = points[i] as Point;
    const next = points[i + 1] as Point;
    const inLength = Math.hypot(corner.x - previous.x, corner.y - previous.y);
    const outLength = Math.hypot(next.x - corner.x, next.y - corner.y);
    if (inLength === 0 || outLength === 0) continue;
    const inX = (corner.x - previous.x) / inLength;
    const inY = (corner.y - previous.y) / inLength;
    const outX = (next.x - corner.x) / outLength;
    const outY = (next.y - corner.y) / outLength;
    // 曲がる角度。まっすぐなら丸めない
    const turn = Math.acos(Math.max(-1, Math.min(1, inX * outX + inY * outY)));
    if (turn < 0.01) continue;
    // 角から円弧の端までの距離。短い辺では、辺の半分までに収める。
    // 最後の角では、矢印の三角に食い込まないよう、三角の手前までに収める
    const isLastCorner = i === points.length - 2;
    const outLimit = isLastCorner ? Math.max(0, outLength - ARROW_LENGTH) : outLength / 2;
    const reach = Math.min(CORNER * Math.tan(turn / 2), inLength / 2, outLimit);
    if (reach < 0.01) continue;
    const radius = reach / Math.tan(turn / 2);
    const start = { x: corner.x - inX * reach, y: corner.y - inY * reach };
    const side = Math.sign(inX * outY - inY * outX);
    // 円弧の中心は、始点から、進む向きの直角 (曲がる側) に半径だけ離れた場所
    const center = { x: start.x - inY * side * radius, y: start.y + inX * side * radius };
    const from = Math.atan2(start.y - center.y, start.x - center.x);
    const steps = Math.max(2, Math.ceil(turn / 0.2));
    for (let step = 0; step <= steps; step++) {
      const angle = from + (side * turn * step) / steps;
      out.push({ x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius });
    }
  }
  const before = out.at(-1) as Point;
  const baseX = last.x - ARROW_LENGTH;
  // 線の溝は、三角の底辺から溝の幅の半分だけ中まで延ばす。
  // 底辺で止めると、線の溝の終わりと三角の縁の間に浅い場所ができ、つなぎ目に影と光が出てしまう。
  if (before.x <= baseX) out.push({ x: baseX + GROOVE_HALF_WIDTH, y: last.y });
  return out;
}

/** 束ねた「いつ」へのパスは破線にする: 道筋を、線 (on) とすき間 (off) に切り分ける。 */
function dashed(path: Point[], on: number, off: number): Point[][] {
  const pieces: Point[][] = [];
  let current: Point[] = [path[0] as Point];
  let drawing = true;
  let remaining = on;
  for (let i = 1; i < path.length; i++) {
    let from = path[i - 1] as Point;
    const to = path[i] as Point;
    let length = Math.hypot(to.x - from.x, to.y - from.y);
    while (length > remaining) {
      const t = remaining / length;
      const cut = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
      if (drawing) {
        current.push(cut);
        pieces.push(current);
      }
      current = [cut];
      drawing = !drawing;
      length -= remaining;
      remaining = drawing ? on : off;
      from = cut;
    }
    remaining -= length;
    if (drawing) current.push(to);
  }
  if (drawing && current.length > 1) pieces.push(current);
  return pieces;
}

/** 溝の見た目。幅は図の座標での値で、拡大率に合わせて画面の pixel に直して渡す。 */
const GROOVE_HALF_WIDTH = 3;
const GROOVE_STYLE: Omit<GrooveStyle, "halfWidth"> = {
  steepness: 1.3,
  lightColor: [1, 1, 1],
  // ブロックの暗い影 (THEME.shade) より少し濃い色。細い溝でも見分けられるようにする
  shadeColor: [0.5, 0.56, 0.66],
  lightGain: 2.2,
  shadeGain: 1.25,
};

/** 矢印の先の三角の 3 点 (到着側は必ず左から右へ入る)。 */
function arrowHead(points: Point[]): [Point, Point, Point] | null {
  const last = points.at(-1);
  if (!last) return null;
  const baseX = last.x - ARROW_LENGTH;
  return [last, { x: baseX, y: last.y - ARROW_HALF_HEIGHT }, { x: baseX, y: last.y + ARROW_HALF_HEIGHT }];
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

  // パス。線は描かず、shader (groove.ts) が、地に刻んだ溝の影と光を描く。
  // 動きの途中は最終の位置に薄く描き、終わりに向けて濃くする。
  ctx.globalAlpha = eased ** 3;
  const paths = layout.edges.flatMap((edge) => {
    const path = flattenPolyline(edge.points);
    if (path.length < 2) return [];
    return edge.bundled ? dashed(path, 8, 6) : [path];
  });
  // 図の座標を、画面の pixel に直して shader に渡す
  const segmentCount = paths.reduce((sum, path) => sum + path.length - 1, 0);
  const segments = new Float32Array(segmentCount * 4);
  let cursor = 0;
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const from = path[i - 1] as Point;
      const to = path[i] as Point;
      segments[cursor++] = from.x * pixelScale + dpr * view.x;
      segments[cursor++] = from.y * pixelScale + dpr * view.y;
      segments[cursor++] = to.x * pixelScale + dpr * view.x;
      segments[cursor++] = to.y * pixelScale + dpr * view.y;
    }
  }
  // 矢印の先の三角も、同じ shader でくぼみとして描く
  const heads = layout.edges.flatMap((edge) => arrowHead(edge.points) ?? []);
  const triangles = new Float32Array(heads.length * 2);
  heads.forEach((point, index) => {
    triangles[index * 2] = point.x * pixelScale + dpr * view.x;
    triangles[index * 2 + 1] = point.y * pixelScale + dpr * view.y;
  });
  const grooves =
    segmentCount > 0
      ? renderGrooves(canvas.width, canvas.height, segments, triangles, { ...GROOVE_STYLE, halfWidth: GROOVE_HALF_WIDTH * pixelScale })
      : null;
  if (grooves) {
    ctx.save();
    ctx.resetTransform();
    ctx.drawImage(grooves, 0, 0);
    ctx.restore();
  } else if (segmentCount > 0) {
    // shader が使えない環境では、線と塗りで描く
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = THEME.edge;
    ctx.fillStyle = THEME.edge;
    for (const path of paths) {
      ctx.beginPath();
      path.forEach((point, index) => (index === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y)));
      ctx.stroke();
    }
    for (let i = 0; i < heads.length; i += 3) {
      ctx.beginPath();
      ctx.moveTo((heads[i] as Point).x, (heads[i] as Point).y);
      ctx.lineTo((heads[i + 1] as Point).x, (heads[i + 1] as Point).y);
      ctx.lineTo((heads[i + 2] as Point).x, (heads[i + 2] as Point).y);
      ctx.fill();
    }
  }
  ctx.setLineDash([]);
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
