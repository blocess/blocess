import { actorCss } from "./actor.tsx";
import { iconCss } from "./Icon.tsx";

/** 描画部品の CSS。bundler の設定に頼らないよう、文字列として持ち、部品が <style> で出力する。 */
export const CARD_WIDTH = 264;
export const FRAME_HEADER_HEIGHT = 32;

export const rendererCss = `${iconCss}${actorCss}
.blc-root { font-family: var(--blc-font, system-ui, sans-serif); position: relative; width: 100%; height: 100%; overflow: hidden; background: #d9d9d9; }
.blc-canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: grab; }
.blc-canvas.is-panning { cursor: grabbing; }
.blc-card, .blc-frame-head, .blc-lane-label { cursor: default; }
.blc-unsupported { padding: 24px; font: 14px/1.6 var(--blc-font, system-ui, sans-serif); color: #33415c; }

.blc-card, .blc-frame-head { box-sizing: border-box; font: 12px/1.5 var(--blc-font, system-ui, sans-serif); color: #1f2733; }
.blc-card *, .blc-frame-head * { box-sizing: border-box; }
.blc-card { position: relative; width: ${CARD_WIDTH}px; padding: 8px 14px 10px; background: #fff;
  border-radius: 8px; }
.blc-card.is-parent { background: #f9fafc; }

.blc-head { display: flex; align-items: center; gap: 4px; }
/* 見出しの名前は入力欄で、文字が枠線と余白の分 (0.25rem) だけ内側から始まる。ほかの行も同じだけ内側に寄せて、文字の頭をそろえる */
.blc-card > :not(.blc-head, .blc-compact, textarea) { padding-left: 0.25rem; }
/* 行の先頭にある入力欄は、自分の枠線と余白の分を戻して、文字の頭を同じ位置にする */
.blc-row > input:first-child, .blc-card .blc-static > input { margin-left: -0.25rem; }
.blc-row > select:first-child { margin-left: -1px; }
.blc-card .blc-details textarea { margin-left: -0.25rem; width: calc(100% + 0.25rem); }
.blc-name { flex: 1; min-width: 0; font-weight: 600; font-size: 13px; }
.blc-label { margin: 6px 0 1px; font-size: 10px; color: #6b7686; }
.blc-row { position: relative; display: flex; align-items: center; gap: 4px; min-height: 22px; }
.blc-text { flex: 1; min-width: 0; }
.blc-static { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.blc-muted { color: #8a94a3; }

.blc-card input, .blc-card textarea, .blc-card select, .blc-frame-head input {
  font: inherit; color: inherit; background: transparent; border: 1px solid transparent; border-radius: 4px;
  padding: 1px 3px; margin: 0; }
.blc-card input:hover, .blc-card textarea:hover, .blc-frame-head input:hover { border-color: #d5dae2; }
.blc-card input:focus, .blc-card textarea:focus, .blc-frame-head input:focus {
  border-color: #4a6fa5; background: #fff; outline: none; }
.blc-card textarea { display: block; width: 100%; resize: none; field-sizing: content; min-height: 22px; }
.blc-card select { padding: 0; max-width: 64px; }
.blc-card.is-selected { outline: 2px solid #2f5fd0; outline-offset: 1px; }
.blc-frame-head.is-selected { background: rgba(47, 95, 208, 0.14); border-radius: 10px 10px 0 0; }
.blc-select.is-on { color: #2f5fd0; }
.blc-finding { flex: none; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; text-align: center;
  font-size: 10px; line-height: 16px; color: #fff; cursor: help; }
.blc-finding.is-warning { background: #c0713a; }
.blc-finding.is-hint { background: #6b7686; }
.blc-card input.blc-pick { flex: none; width: 12px; height: 12px; margin: 0 2px 0 0; padding: 0; }
.blc-unbundle { display: block; }
.blc-recipient { min-height: 18px; padding-left: 4px; font-size: 11px; }
.blc-card .blc-recipient select { max-width: 180px; }
.blc-toolbar { position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 8px;
  padding: 6px 12px; background: #fff; border: 1px solid #b9c0cc; border-radius: 8px; box-shadow: 0 2px 8px rgb(31 39 51 / 0.15);
  font: 12px/1.5 var(--blc-font, system-ui, sans-serif); color: #1f2733; }
.blc-toolbar button { padding: 2px 10px; border: 1px solid #b9c0cc; border-radius: 6px; background: #fff; font: inherit; cursor: pointer; }
.blc-toolbar button.is-primary { background: #2f5fd0; border-color: #2f5fd0; color: #fff; }
.blc-compact { display: none; }
.blc-root.is-compact .blc-card > :not(.blc-compact) { visibility: hidden; }
.blc-root.is-compact .blc-compact { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center;
  gap: 10px; padding: 12px 16px; overflow: hidden; }
.blc-compact strong { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden;
  font-size: 26px; line-height: 1.25; overflow-wrap: anywhere; }
.blc-compact > span { display: flex; align-items: center; gap: 8px; overflow: hidden; font-size: 18px; line-height: 1.3; color: #6b7686; white-space: nowrap; }
.blc-root.is-compact .blc-frame-head .blc-name { font-size: 22px; }
.blc-root.is-compact .blc-frame-head .blc-select, .blc-root.is-compact .blc-frame-head .blc-finding { display: none; }
.blc-details-toggle .blc-icon { font-size: 14px; margin-right: 1px; }
.blc-recipient .blc-icon { font-size: 13px; }
.blc-details-toggle { display: block; margin-top: 6px; text-align: left; color: #6b7686; }
.blc-details { margin-top: 2px; padding-top: 2px; border-top: 1px dashed #d5dae2; }
.blc-field-label { flex: none; width: 52px; font-size: 10px; color: #6b7686; }
.blc-card input.blc-num { width: 72px; text-align: right; appearance: textfield; }
.blc-num::-webkit-inner-spin-button, .blc-num::-webkit-outer-spin-button { appearance: none; margin: 0; }

.blc-btn { flex: none; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 50%;
  background: #fff; color: #4a6fa5; font: 12px/1 var(--blc-font, system-ui, sans-serif); cursor: pointer; }
.blc-btn { display: inline-flex; align-items: center; justify-content: center; }
.blc-btn .blc-icon { font-size: 14px; }
.blc-btn:hover { background: #e9eff8; }
.blc-btn.is-quiet { color: #8a94a3; background: transparent; }
/* 操作のアイコンと確認したい点の印は、カードに pointer を載せるか、カードの中を入力している間だけ見せる。hover の無い端末 (touch) では常に見せる */
@media (hover: hover) {
  .blc-card:not(:hover):not(:focus-within) :is(.blc-btn:not(.is-on), .blc-finding) { opacity: 0; }
}
.blc-link { padding: 0; border: 0; background: none; color: #4a6fa5; font: inherit; font-size: 11px; cursor: pointer; }
/* 右端の + (次のブロック) と左端の + (「いつ」の追加)。ブロックの枠の内側に置く。 */
.blc-handle { position: absolute; right: -11px; top: 50%; margin-top: -9px; cursor: crosshair; }
.blc-row:has(> .blc-handle) { padding-right: 9px; }
.blc-add-trigger { position: absolute; left: -4px; top: 30px; }
.blc-actors { display: flex; flex-wrap: wrap; gap: 4px; min-height: 24px; align-items: center; }
.blc-lane-label { box-sizing: border-box; display: flex; align-items: flex-start; gap: 8px; padding: 0 8px 0 0;
  font: 13px/1.4 var(--blc-font, system-ui, sans-serif); color: #33415c; }
.blc-lane-text { display: flex; flex-direction: column; min-width: 0; }
.blc-lane-text strong { overflow-wrap: anywhere; font-weight: 600; }
.blc-lane-text small { font-size: 11px; color: #6b7686; }

.blc-frame-head { display: flex; align-items: center; gap: 4px; height: ${FRAME_HEADER_HEIGHT}px;
  /* 閉じた親のカード (padding 8px 14px) と見出しの位置をそろえ、開閉でボタンと名前が動かないようにする */
  padding: 8px 14px 2px; }
.blc-root.is-compact .blc-frame-head { padding-top: 0; }
`;
