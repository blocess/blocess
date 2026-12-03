/**
 * パスの経路計算。カードと枠の見出しを避けて、右端から左端へ直角の折れ線を引く。
 * 障害物の端から一定の距離にある線だけを通り道の候補にし、長さと曲がる回数が最小の経路を選ぶ。
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface P {
  x: number;
  y: number;
}

/** 曲がり 1 回を、この長さの遠回りと同じ重さで数える */
const BEND_COST = 48;
/** 探す範囲を、両端を囲む四角からどれだけ広げるか。狭い順に試す。 */
const WINDOWS = [64, 320, Infinity];

class Heap {
  private items: [number, number][] = [];
  get size(): number {
    return this.items.length;
  }
  push(cost: number, value: number): void {
    const items = this.items;
    let i = items.length;
    items.push([cost, value]);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if ((items[parent] as [number, number])[0] <= cost) break;
      [items[i], items[parent]] = [items[parent] as [number, number], items[i] as [number, number]];
      i = parent;
    }
  }
  pop(): [number, number] {
    const items = this.items;
    const top = items[0] as [number, number];
    const last = items.pop() as [number, number];
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < items.length && (items[l] as [number, number])[0] < (items[m] as [number, number])[0]) m = l;
        if (r < items.length && (items[r] as [number, number])[0] < (items[m] as [number, number])[0]) m = r;
        if (m === i) break;
        [items[i], items[m]] = [items[m] as [number, number], items[i] as [number, number]];
        i = m;
      }
    }
    return top;
  }
}

const unique = (values: number[]): number[] => [...new Set(values)].sort((a, b) => a - b);

/** 一直線に並んだ途中の点と、重なった点を取り除く。 */
function simplify(points: P[]): P[] {
  const result: P[] = [];
  for (const p of points) {
    const a = result.at(-2);
    const b = result.at(-1);
    if (b && b.x === p.x && b.y === p.y) continue;
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) result.pop();
    result.push(p);
  }
  return result;
}

/**
 * start (出発側の右端の点) から end (到着側の左端の点) までの経路を返す。
 * 最初と最後は必ず水平で、到着側には左から入る。見つからなければ null。
 */
export function routeAround(start: P, end: P, obstacles: readonly Rect[], margin: number): P[] | null {
  const from = { x: start.x + margin, y: start.y };
  const to = { x: end.x - margin, y: end.y };
  // 障害物からこの距離より内側は通れない。margin ちょうどの線は通れる。
  const clearance = margin - 1;

  for (const reach of WINDOWS) {
    const left = Math.min(from.x, to.x) - reach;
    const right = Math.max(from.x, to.x) + reach;
    const top = Math.min(from.y, to.y) - reach;
    const bottom = Math.max(from.y, to.y) + reach;
    const near = obstacles.filter(
      (o) => o.x - margin <= right && o.x + o.width + margin >= left && o.y - margin <= bottom && o.y + o.height + margin >= top,
    );
    const inside = (v: number, lo: number, hi: number): boolean => v >= lo && v <= hi;
    const xs = unique([from.x, to.x, ...near.flatMap((o) => [o.x - margin, o.x + o.width + margin])].filter((x) => inside(x, left, right)));
    const ys = unique([from.y, to.y, ...near.flatMap((o) => [o.y - margin, o.y + o.height + margin])].filter((y) => inside(y, top, bottom)));
    const blocked = (ax: number, ay: number, bx: number, by: number): boolean => {
      const mx = (ax + bx) / 2;
      const my = (ay + by) / 2;
      for (const o of near) {
        if (mx > o.x - clearance && mx < o.x + o.width + clearance && my > o.y - clearance && my < o.y + o.height + clearance) return true;
      }
      return false;
    };
    if (blocked(from.x, from.y, from.x, from.y) || blocked(to.x, to.y, to.x, to.y)) continue;

    // 状態 = (x の番号, y の番号, 向き)。向き 0: 水平に動いて着いた、1: 垂直に動いて着いた。
    const nx = xs.length;
    const ny = ys.length;
    const key = (ix: number, iy: number, dir: number): number => (iy * nx + ix) * 2 + dir;
    const startKey = key(xs.indexOf(from.x), ys.indexOf(from.y), 0);
    const goalX = xs.indexOf(to.x);
    const goalY = ys.indexOf(to.y);
    const cost = new Map<number, number>([[startKey, 0]]);
    const previous = new Map<number, number>();
    const heap = new Heap();
    heap.push(0, startKey);
    let goal = -1;
    while (heap.size > 0) {
      const [c, k] = heap.pop();
      if (c > (cost.get(k) as number)) continue;
      const dir = k & 1;
      const cell = k >> 1;
      const ix = cell % nx;
      const iy = (cell - ix) / nx;
      if (ix === goalX && iy === goalY && dir === 0) {
        goal = k;
        break;
      }
      const x = xs[ix] as number;
      const y = ys[iy] as number;
      const step = (jx: number, jy: number, nextDir: number): void => {
        if (jx < 0 || jx >= nx || jy < 0 || jy >= ny) return;
        const tx = xs[jx] as number;
        const ty = ys[jy] as number;
        if (blocked(x, y, tx, ty)) return;
        const next = key(jx, jy, nextDir);
        const total = c + Math.abs(tx - x) + Math.abs(ty - y) + (nextDir === dir ? 0 : BEND_COST);
        if (total < (cost.get(next) ?? Infinity)) {
          cost.set(next, total);
          previous.set(next, k);
          heap.push(total, next);
        }
      };
      step(ix + 1, iy, 0);
      step(ix - 1, iy, 0);
      step(ix, iy + 1, 1);
      step(ix, iy - 1, 1);
      // 到着点では、最後を水平にするために向きだけ変えられる (曲がり 1 回分)
      if (ix === goalX && iy === goalY && dir === 1) {
        const next = key(ix, iy, 0);
        if (c + BEND_COST < (cost.get(next) ?? Infinity)) {
          cost.set(next, c + BEND_COST);
          previous.set(next, k);
          heap.push(c + BEND_COST, next);
        }
      }
    }
    if (goal < 0) continue;
    const path: P[] = [];
    for (let k: number | undefined = goal; k !== undefined; k = previous.get(k)) {
      const cell = k >> 1;
      const ix = cell % nx;
      path.unshift({ x: xs[ix] as number, y: ys[(cell - ix) / nx] as number });
    }
    return simplify([start, ...path, end]);
  }
  return null;
}

/** 同じ通り道に重なったパスをずらす間隔と、ずらす幅の上限 (障害物までの余白より小さくする) */
const NUDGE_SPACING = 5;
const NUDGE_LIMIT = 5;

/**
 * 同じ線の上に重なった区間を、少しずつずらして見分けられるようにする。paths を書き換える。
 * 両端の区間 (カードにつながる部分) は動かさない。keys が同じパス (同じ成果から出るもの) は、枝分かれとして重ねたままにする。
 */
export function separateOverlaps(paths: P[][], keys: readonly string[]): void {
  interface Segment {
    path: number;
    index: number;
    at: number;
    lo: number;
    hi: number;
  }
  for (const vertical of [true, false]) {
    const segments: Segment[] = [];
    paths.forEach((points, path) => {
      for (let i = 1; i < points.length - 2; i++) {
        const a = points[i] as P;
        const b = points[i + 1] as P;
        if (vertical ? a.x !== b.x : a.y !== b.y) continue;
        const [u, v] = vertical ? [a.y, b.y] : [a.x, b.x];
        if (u === v) continue;
        segments.push({ path, index: i, at: vertical ? a.x : a.y, lo: Math.min(u, v), hi: Math.max(u, v) });
      }
    });
    segments.sort((p, q) => p.at - q.at || p.lo - q.lo);
    let cluster: Segment[] = [];
    let reach = -Infinity;
    /** segment を offset だけずらしたときの、前後を含む 3 区間。 */
    const shifted = (segment: Segment, offset: number): [P, P][] => {
      const points = paths[segment.path] as P[];
      const move = (p: P): P => (vertical ? { x: segment.at + offset, y: p.y } : { x: p.x, y: segment.at + offset });
      const a = move(points[segment.index] as P);
      const b = move(points[segment.index + 1] as P);
      return [
        [points[segment.index - 1] as P, a],
        [a, b],
        [b, points[segment.index + 2] as P],
      ];
    };
    const flush = (): void => {
      const tracks = [...new Set(cluster.map((segment) => keys[segment.path] as string))];
      if (tracks.length > 1) {
        const spacing = Math.min(NUDGE_SPACING, (NUDGE_LIMIT * 2) / (tracks.length - 1));
        const offsetIn = (order: string[], segment: Segment): number =>
          (order.indexOf(keys[segment.path] as string) - (order.length - 1) / 2) * spacing;
        // 並べ方を総当たりして、ずらした区間どうしの交差がいちばん少ないものを選ぶ (4 本まで)
        let best = tracks;
        if (tracks.length <= 4) {
          let fewest = Infinity;
          for (const order of permutations(tracks)) {
            const pieces = cluster.map((segment) => ({ key: keys[segment.path], lines: shifted(segment, offsetIn(order, segment)) }));
            let count = 0;
            for (let i = 0; i < pieces.length; i++) {
              for (let j = i + 1; j < pieces.length; j++) {
                const [p, q] = [pieces[i] as (typeof pieces)[number], pieces[j] as (typeof pieces)[number]];
                if (p.key === q.key) continue;
                for (const l of p.lines) for (const m of q.lines) if (crosses(l, m)) count++;
              }
            }
            if (count < fewest) {
              fewest = count;
              best = order;
            }
          }
        }
        for (const segment of cluster) {
          const [, [a, b]] = shifted(segment, offsetIn(best, segment)) as [[P, P], [P, P], [P, P]];
          (paths[segment.path] as P[])[segment.index] = a;
          (paths[segment.path] as P[])[segment.index + 1] = b;
        }
      }
      cluster = [];
      reach = -Infinity;
    };
    for (const segment of segments) {
      if (cluster.length > 0 && (segment.at !== (cluster[0] as Segment).at || segment.lo >= reach)) flush();
      cluster.push(segment);
      reach = Math.max(reach, segment.hi);
    }
    flush();
  }
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

/** 水平の区間と垂直の区間が、端以外で交わるか。 */
function crosses(l: [P, P], m: [P, P]): boolean {
  const lVertical = l[0].x === l[1].x;
  const mVertical = m[0].x === m[1].x;
  if (lVertical === mVertical) return false;
  const [v, h] = lVertical ? [l, m] : [m, l];
  const x = v[0].x;
  const y = h[0].y;
  return (
    x > Math.min(h[0].x, h[1].x) && x < Math.max(h[0].x, h[1].x) && y > Math.min(v[0].y, v[1].y) && y < Math.max(v[0].y, v[1].y)
  );
}
