/**
 * 図を HTML-in-Canvas で描く部品。
 * 図と開閉の状態を受け取って描き、操作は Intent として外に出す。図は書き換えない。
 */
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type Ref,
} from "react";
import { getBlock, isLeaf, type Diagram, type Finding, type Id } from "@blocess/core";
import { layoutLanes, layoutNested, type LayoutOptions, type LayoutResult, type Size } from "@blocess/layout";
import { LaneLabel } from "./actor.tsx";
import { FrameHead, LeafCard, ParentCard, type CardContext } from "./Card.tsx";
import { findingsByBlock } from "./findings.ts";
import type { Intent } from "./intent.ts";
import { paintDiagram, type Box, type DragLine, type View } from "./paint.ts";
import { CARD_WIDTH, FRAME_HEADER_HEIGHT } from "./sizes.ts";
import styles from "./styles.module.css";

export interface DiagramCanvasProps {
  diagram: Diagram;
  /** 開いている親ブロック */
  expanded: ReadonlySet<Id>;
  onToggleExpand?(blockId: Id): void;
  onIntent?(intent: Intent): void;
  /** true なら入力と追加・削除の操作を出さない (閲覧者用) */
  readOnly?: boolean;
  /** 表示位置と拡大率。省くと、最初の配置が画面に収まるように決める。 */
  initialView?: View;
  layoutOptions?: Partial<LayoutOptions>;
  /** nested: 入れ子表示 (既定、正方形に近づける)。lanes: 登場人物ごとのレーン表示 (横に長くなる)。 */
  mode?: "nested" | "lanes";
  /** 入力の抜けとボトルネック候補。渡すと、該当するブロックに印を出す。 */
  findings?: readonly Finding[];
  ref?: Ref<DiagramCanvasHandle>;
  /** 拡大率が変わるたびに呼ばれる (1 が等倍) */
  onScaleChange?(scale: number): void;
  /** false で、配置が変わったときの動きをなくす。OS の「視差効果を減らす」設定でも動きはなくなる。 */
  animate?: boolean;
  /** token が変わるたびに、blockId のブロックを画面の中央に出す (見えている場合)。 */
  focus?: { blockId: Id; token: number };
}

/** 外から呼べる操作。ref で受け取る。 */
export interface DiagramCanvasHandle {
  zoomIn(): void;
  zoomOut(): void;
  /** 最初の表示 (全体が収まる拡大率、最大で等倍) に戻す */
  resetZoom(): void;
}

/** この browser が HTML-in-Canvas に対応しているか (Chrome 157 以降)。 */
export function supportsHtmlInCanvas(): boolean {
  if (typeof document === "undefined") return false;
  const canvas = document.createElement("canvas");
  canvas.setAttribute("content", "drawable");
  return (canvas as unknown as { content?: string }).content === "drawable";
}

interface Anchors {
  outcomes: ReadonlyMap<Id, number>;
  triggers: ReadonlyMap<Id, number>;
}
const NO_ANCHORS: Anchors = { outcomes: new Map(), triggers: new Map() };

/** el の上端から ancestor の上端までの距離 (拡大率の影響を受けない)。 */
function offsetTopWithin(el: HTMLElement, ancestor: HTMLElement): number {
  let top = 0;
  let current: HTMLElement | null = el;
  while (current && current !== ancestor) {
    top += current.offsetTop;
    current = current.offsetParent as HTMLElement | null;
  }
  return top;
}

const sameMap = (a: ReadonlyMap<Id, number>, b: ReadonlyMap<Id, number>): boolean =>
  a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);

const DRAG_THRESHOLD = 4;
/** この拡大率より小さいときは、ブロックを名前と担当者だけの簡略表示にする */
const COMPACT_SCALE = 0.45;
/** 開閉や追加で配置が変わったときの、動きの長さ (ms) */
const MOTION_MS = 220;
/** 「確認したい点」などからブロックに移動したとき、最低でもこの拡大率にする */
const FOCUS_MIN_SCALE = 0.8;
const FIT_PADDING = 32;
const MIN_SCALE = 0.1;
const MAX_SCALE = 4;
/** button 1 回分の拡大率 */
const ZOOM_STEP = 1.25;

/** CSS に渡す大きさ */
const ROOT_STYLE = { "--blc-card-width": `${CARD_WIDTH}px`, "--blc-frame-header-height": `${FRAME_HEADER_HEIGHT}px` } as CSSProperties;

export function DiagramCanvas(props: DiagramCanvasProps): ReactNode {
  const { diagram, expanded, readOnly = false } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const shownRef = useRef(new Map<string, Box>());
  const motionRef = useRef<{ from: Map<string, Box>; start: number } | null>(null);
  const nodeKeyRef = useRef("");
  const animateRef = useRef(true);
  animateRef.current = props.animate ?? true;
  const onScaleChangeRef = useRef(props.onScaleChange);
  onScaleChangeRef.current = props.onScaleChange;
  const reportedScale = useRef<number | null>(null);
  /** 拡大率に合わせて、簡略表示に切り替える (React を通さず class だけを変える)。拡大率が変わっていれば外に知らせる。 */
  const syncCompact = useCallback(() => {
    const scale = viewRef.current.scale;
    rootRef.current?.toggleAttribute("data-compact", scale < COMPACT_SCALE);
    if (canvasRef.current) canvasRef.current.dataset.scale = String(scale);
    if (reportedScale.current !== scale) {
      reportedScale.current = scale;
      onScaleChangeRef.current?.(scale);
    }
  }, []);
  /** (px, py) の位置を動かさずに、拡大率を変える。位置は canvas の左上からの距離。 */
  const zoomAt = useCallback(
    (px: number, py: number, nextScale: number) => {
      const view = viewRef.current;
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, nextScale));
      const k = scale / view.scale;
      viewRef.current = { scale, x: px - (px - view.x) * k, y: py - (py - view.y) * k };
      syncCompact();
      canvasRef.current?.requestPaint();
    },
    [syncCompact],
  );
  /** 全体が画面に収まる拡大率 (最大で等倍) にして、中央に置く。 */
  const fit = useCallback(() => {
    const canvas = canvasRef.current;
    const layout = layoutRef.current;
    if (!canvas || !layout || canvas.clientWidth === 0) return;
    const scale = Math.min(
      1,
      (canvas.clientWidth - FIT_PADDING * 2) / layout.width,
      (canvas.clientHeight - FIT_PADDING * 2) / layout.height,
    );
    viewRef.current = {
      scale,
      x: (canvas.clientWidth - layout.width * scale) / 2,
      y: Math.max(FIT_PADDING, (canvas.clientHeight - layout.height * scale) / 2),
    };
  }, []);
  useImperativeHandle(
    props.ref,
    () => {
      const zoomCenter = (factor: number): void => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        autoFitRef.current = false;
        zoomAt(canvas.clientWidth / 2, canvas.clientHeight / 2, viewRef.current.scale * factor);
      };
      return {
        zoomIn: () => zoomCenter(ZOOM_STEP),
        zoomOut: () => zoomCenter(1 / ZOOM_STEP),
        resetZoom: () => {
          fit();
          syncCompact();
          canvasRef.current?.requestPaint();
        },
      };
    },
    [zoomAt, fit, syncCompact],
  );
  const viewRef = useRef<View>(props.initialView ?? { x: FIT_PADDING, y: FIT_PADDING, scale: 1 });
  const fittedRef = useRef(props.initialView !== undefined);
  const autoFitRef = useRef(props.initialView === undefined);
  const layoutRef = useRef<LayoutResult | null>(null);
  const dragRef = useRef<DragLine | null>(null);
  const [sizes, setSizes] = useState<ReadonlyMap<Id, Size>>(new Map());
  const [anchors, setAnchors] = useState<Anchors>(NO_ANCHORS);
  const [selection, setSelection] = useState<ReadonlySet<Id>>(new Set());
  // 消えたブロックは選択から外す
  const selected = useMemo(() => new Set([...selection].filter((id) => diagram.blocks[id])), [selection, diagram]);
  const findings = useMemo(() => findingsByBlock(diagram, props.findings ?? []), [diagram, props.findings]);
  const pendingFocus = useRef<Id | null>(null);
  const supported = useMemo(supportsHtmlInCanvas, []);

  // 表示する node: 開いた親は枠、それ以外はカード
  const visible = useMemo(() => {
    const cards: Id[] = [];
    const frames: Id[] = [];
    const visit = (id: Id): void => {
      const block = getBlock(diagram, id);
      if (!isLeaf(block) && expanded.has(id)) {
        frames.push(id);
        block.childIds.forEach(visit);
      } else {
        cards.push(id);
      }
    };
    diagram.rootIds.forEach(visit);
    return { cards, frames };
  }, [diagram, expanded]);

  const mode = props.mode ?? "nested";
  // 表示を切り替えたら、全体が収まる拡大率に合わせ直す
  const lastMode = useRef(mode);
  if (lastMode.current !== mode) {
    lastMode.current = mode;
    fittedRef.current = false;
  }
  const layout = useMemo(
    () =>
      (mode === "lanes" ? layoutLanes : layoutNested)({
        diagram,
        expanded,
        sizes,
        anchors,
        options: {
          defaultSize: { width: CARD_WIDTH, height: 200 },
          frameHeader: FRAME_HEADER_HEIGHT,
          laneLabelWidth: 184,
          // ブロックの影が広がる分、間隔を広めに取る
          gapX: 56,
          gapY: 40,
          bandGap: 56,
          framePadding: 28,
          // パスがブロックに入る手前のまっすぐな部分。矢印の三角 (12) と曲がり角の丸み (8) が収まる長さにする
          edgeMargin: 20,
          ...props.layoutOptions,
        },
      }),
    [diagram, expanded, sizes, anchors, props.layoutOptions, mode],
  );
  layoutRef.current = layout;
  const diagramRef = useRef(diagram);
  diagramRef.current = diagram;
  const frameWidths = useMemo(
    () => new Map(layout.nodes.filter((n) => n.kind === "frame").map((n) => [n.id, n.width])),
    [layout],
  );

  const requestPaint = useCallback(() => canvasRef.current?.requestPaint(), []);

  // 描画と、canvas の解像度の調整
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !supported) return;
    const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
    canvas.onpaint = () => {
      if (!layoutRef.current) return;
      const motion = motionRef.current;
      const t = motion ? Math.min(1, (performance.now() - motion.start) / MOTION_MS) : 1;
      if (t >= 1) motionRef.current = null;
      paintDiagram(
        canvas,
        ctx,
        layoutRef.current,
        viewRef.current,
        dragRef.current,
        diagramRef.current,
        motion && t < 1 ? { from: motion.from, t } : null,
        shownRef.current,
      );
      // 動きの途中は、次の frame も描く
      if (motionRef.current) requestAnimationFrame(() => canvas.requestPaint());
      canvas.dataset.paints = String(Number(canvas.dataset.paints ?? 0) + 1);
    };
    const resize = new ResizeObserver(() => {
      const dpr = window.devicePixelRatio;
      canvas.width = Math.round(canvas.clientWidth * dpr);
      canvas.height = Math.round(canvas.clientHeight * dpr);
      canvas.requestPaint();
    });
    resize.observe(canvas);
    // font が後から読み込まれたら描き直す
    const repaint = (): void => canvas.requestPaint();
    document.fonts.addEventListener("loadingdone", repaint);
    return () => {
      document.fonts.removeEventListener("loadingdone", repaint);
      resize.disconnect();
      canvas.onpaint = null;
    };
  }, [supported]);

  // カードの大きさを測る。内容で高さが変わるたびに配置をやり直す。
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !supported) return;
    const observer = new ResizeObserver(() => {
      setSizes((previous) => {
        let next: Map<Id, Size> | null = null;
        for (const el of canvas.querySelectorAll<HTMLElement>(":scope > [data-block-id]")) {
          const id = el.dataset.blockId as Id;
          const size = { width: el.offsetWidth, height: el.offsetHeight };
          const old = previous.get(id);
          if (old && old.width === size.width && old.height === size.height) continue;
          next ??= new Map(previous);
          next.set(id, size);
        }
        return next ?? previous;
      });
    });
    for (const el of canvas.querySelectorAll(":scope > [data-block-id]")) observer.observe(el);
    return () => observer.disconnect();
  }, [visible, supported]);

  // パスの両端にする行 (成果と「いつ」) の高さを測る。行が動くのはカードの大きさが変わるときだけ。
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !supported) return;
    const outcomes = new Map<Id, number>();
    const triggers = new Map<Id, number>();
    for (const row of canvas.querySelectorAll<HTMLElement>("[data-anchor-outcome], [data-trigger-id]")) {
      const card = row.closest<HTMLElement>("[data-block-id]");
      if (!card) continue;
      const y = offsetTopWithin(row, card) + row.offsetHeight / 2;
      if (row.dataset.anchorOutcome !== undefined) outcomes.set(row.dataset.anchorOutcome, y);
      else triggers.set(row.dataset.triggerId as Id, y);
    }
    setAnchors((previous) =>
      sameMap(previous.outcomes, outcomes) && sameMap(previous.triggers, triggers) ? previous : { outcomes, triggers },
    );
  }, [sizes, visible, readOnly, supported]);

  // 配置が変わったら描き直す。最初の 1 回は、全体が画面に収まる拡大率にする。
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !supported) return;
    const measured = visible.cards.every((id) => sizes.has(id));
    // 利用者が操作するまでは、大きさが変わるたびに合わせ直す (font の読み込みでカードの大きさが変わるため)
    if ((autoFitRef.current || !fittedRef.current) && measured && canvas.clientWidth > 0) {
      fittedRef.current = true;
      fit();
    }
    const target = pendingFocus.current === null ? undefined : layout.nodes.find((n) => n.id === pendingFocus.current);
    if (target && measured) {
      pendingFocus.current = null;
      autoFitRef.current = false;
      const scale = Math.max(viewRef.current.scale, FOCUS_MIN_SCALE);
      viewRef.current = {
        scale,
        x: canvas.clientWidth / 2 - (target.x + target.width / 2) * scale,
        y: canvas.clientHeight / 2 - (target.y + Math.min(target.height, canvas.clientHeight / scale) / 2) * scale,
      };
    }
    // 表示する node の組み合わせが変わったとき (開閉、追加、削除、表示の切り替え) だけ動かす
    const nodeKey = `${mode}:${layout.nodes.map((node) => `${node.id}${node.kind === "frame" ? "+" : ""}`).join(",")}`;
    if (nodeKey !== nodeKeyRef.current) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (nodeKeyRef.current !== "" && shownRef.current.size > 0 && animateRef.current && !reduce) {
        motionRef.current = { from: new Map(shownRef.current), start: performance.now() };
      }
      nodeKeyRef.current = nodeKey;
    }
    syncCompact();
    canvas.dataset.measured = String(measured);
    canvas.requestPaint();
  }, [layout, sizes, visible, supported, props.focus?.token, mode, syncCompact]);

  // focus の依頼を覚えておき、配置が決まった時点で (上の effect が) 画面を動かす
  const focusToken = props.focus?.token;
  const focusBlockId = props.focus?.blockId;
  const lastFocusToken = useRef<number | undefined>(undefined);
  if (focusToken !== lastFocusToken.current) {
    lastFocusToken.current = focusToken;
    pendingFocus.current = focusBlockId ?? null;
  }

  // 移動と拡大縮小
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !supported) return;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const view = viewRef.current;
      // 行単位で届く mouse は pixel に直す
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const dx = event.deltaX * unit;
      const dy = event.deltaY * unit;
      // scroll は上下左右の移動。Cmd (Windows などでは Ctrl) を押しながらの縦の scroll と、trackpad の pinch は拡大縮小
      if (!event.metaKey && !event.ctrlKey) {
        viewRef.current = { ...view, x: view.x - dx, y: view.y - dy };
        canvas.requestPaint();
        return;
      }
      // trackpad の pinch (ctrlKey だけが付いて届く) は動きが小さいので、感度を上げる
      const rect = canvas.getBoundingClientRect();
      const sensitivity = event.ctrlKey && !event.metaKey ? 0.01 : 0.0015;
      zoomAt(event.clientX - rect.left, event.clientY - rect.top, view.scale * Math.exp(-dy * sensitivity));
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [supported, zoomAt]);

  /** 画面上の座標を、図の座標に直す。 */
  const toDiagram = useCallback((clientX: number, clientY: number) => {
    const rect = (canvasRef.current as HTMLCanvasElement).getBoundingClientRect();
    const view = viewRef.current;
    return { x: (clientX - rect.left - view.x) / view.scale, y: (clientY - rect.top - view.y) / view.scale };
  }, []);

  /** pointer を追い、離されたときに moved (動いたか) と最後の event を渡す。 */
  const track = useCallback(
    (onMove: (event: PointerEvent, moved: boolean) => void, onEnd: (event: PointerEvent, moved: boolean) => void, start: { x: number; y: number }) => {
      let moved = false;
      const move = (event: PointerEvent): void => {
        moved ||= Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_THRESHOLD;
        onMove(event, moved);
      };
      const up = (event: PointerEvent): void => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        onEnd(event, moved);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
    [],
  );

  // カードに渡す関数は作り直さない (カードの描き直しを省くため)。最新の props は ref から読む。
  const latest = useRef({ diagram, onIntent: props.onIntent, onToggleExpand: props.onToggleExpand });
  latest.current = { diagram, onIntent: props.onIntent, onToggleExpand: props.onToggleExpand };
  const { onIntent } = props;
  const actions = useMemo<Pick<CardContext, "emit" | "toggle" | "toggleSelect" | "startHandle">>(
    () => ({
      emit: (intent) => latest.current.onIntent?.(intent),
      toggle: (blockId) => latest.current.onToggleExpand?.(blockId),
      toggleSelect: (blockId) =>
        setSelection((previous) => {
          const next = new Set(previous);
          if (!next.delete(blockId)) next.add(blockId);
          return next;
        }),
      startHandle: (event, source, after) => {
        event.preventDefault();
        const from = toDiagram(event.clientX, event.clientY);
        track(
          (move, moved) => {
            if (!moved || !("outcomeId" in source)) return;
            dragRef.current = { from, to: toDiagram(move.clientX, move.clientY) };
            requestPaint();
          },
          (up, moved) => {
            const { diagram: current, onIntent: send, onToggleExpand: toggle } = latest.current;
            dragRef.current = null;
            requestPaint();
            if (!moved) {
              send?.(after === undefined ? { type: "addNext", source } : { type: "addNext", source, after });
              return;
            }
            if (!("outcomeId" in source)) return;
            const target = document.elementFromPoint(up.clientX, up.clientY)?.closest<HTMLElement>("[data-block-id]");
            const targetBlockId = target?.dataset.blockId;
            if (targetBlockId === undefined) return;
            // 閉じた親に落とした場合は、中の子を選べるように開く
            if (isLeaf(getBlock(current, targetBlockId))) {
              send?.({ type: "connect", outcomeId: source.outcomeId, targetBlockId });
            } else {
              toggle?.(targetBlockId);
            }
          },
          { x: event.clientX, y: event.clientY },
        );
      },
    }),
    [toDiagram, track, requestPaint],
  );
  const outcomeTexts = useMemo(() => {
    const texts = new Map<Id, string>();
    for (const block of Object.values(diagram.blocks)) for (const outcome of block.outcomes) texts.set(outcome.id, outcome.text);
    return texts;
  }, [diagram]);
  const ctx = useMemo<CardContext>(
    () => ({ diagram, readOnly, selected, findings, outcomeTexts, ...actions }),
    [diagram, readOnly, selected, findings, outcomeTexts, actions],
  );

  const stopAutoFit = (): void => {
    autoFitRef.current = false;
  };

  /** 何もない場所を引きずるか、中 button でどこでも引きずって、表示位置を動かす。 */
  const onPanPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const onBackground = event.target === event.currentTarget && event.button === 0;
    if (!onBackground && event.button !== 1) return;
    event.preventDefault();
    const canvas = event.currentTarget;
    const start = { x: event.clientX, y: event.clientY };
    const origin = viewRef.current;
    canvas.toggleAttribute("data-panning", true);
    track(
      (move) => {
        viewRef.current = { ...origin, x: origin.x + move.clientX - start.x, y: origin.y + move.clientY - start.y };
        requestPaint();
      },
      () => canvas.toggleAttribute("data-panning", false),
      start,
    );
  };

  if (!supported) {
    return (
      <div className={styles.root} data-part="root">
        <p className={styles.unsupported}>この画面は Chrome 157 以降で開いてください。</p>
      </div>
    );
  }
  return (
    <div
      className={styles.root}
      data-part="root"
      style={ROOT_STYLE}
      ref={rootRef}
      onPointerDownCapture={stopAutoFit}
      onKeyDownCapture={stopAutoFit}
      onWheelCapture={stopAutoFit}
    >
      <datalist id="blc-actors">
        {diagram.actorOrder.map((id) => (
          <option key={id} value={diagram.actors[id]?.name} />
        ))}
      </datalist>
      <canvas ref={canvasRef} className={styles.canvas} data-part="canvas" content="drawable" onPointerDown={onPanPointerDown}>
        {(layout.lanes ?? []).map((lane) => (
          <LaneLabel key={`lane-${lane.actorId ?? ""}`} diagram={diagram} actorId={lane.actorId} width={(layout.laneLabelWidth ?? 0) - 16} />
        ))}
        {visible.frames.map((id) => (
          <FrameHead key={`frame-${id}`} block={getBlock(diagram, id)} width={frameWidths.get(id) ?? CARD_WIDTH} ctx={ctx} />
        ))}
        {visible.cards.map((id) => {
          const block = getBlock(diagram, id);
          return isLeaf(block) ? (
            <LeafCard key={id} block={block} ctx={ctx} />
          ) : (
            <ParentCard key={id} block={block} ctx={ctx} />
          );
        })}
      </canvas>
      {!readOnly && selected.size > 0 && (
        <div className={styles.toolbar} role="toolbar" aria-label="選んだブロックの操作">
          <span>{selected.size} 個を選択中</span>
          <button
            type="button"
            className={styles.primary}
            onClick={() => {
              // 図の中での並び順でまとめる
              const order = new Map(layout.nodes.map((node, index) => [node.id, index]));
              const blockIds = [...selected].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
              onIntent?.({ type: "group", blockIds });
              setSelection(new Set());
            }}
          >
            まとめる
          </button>
          <button type="button" onClick={() => setSelection(new Set())}>
            選択をやめる
          </button>
        </div>
      )}
    </div>
  );
}
