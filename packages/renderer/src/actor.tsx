/** 登場人物の色とアイコン。 */
import type { CSSProperties, ReactNode } from "react";
import type { Diagram, Id } from "@blocess/core";
import { Icon } from "./Icon.tsx";

/** 登場人物に、並び順で割り当てる色 */
const ACTOR_COLORS = ["#4a6fa5", "#c0713a", "#4f8a5b", "#8a5fa8", "#b0506a", "#3f8f96", "#8c7a2e", "#6a7280"];
const NO_ACTOR_COLOR = "#9aa3b2";

/** 登場人物の色。並び順で決まる。 */
export function actorColorOf(diagram: Diagram, actorId: Id | null): string {
  if (actorId === null) return NO_ACTOR_COLOR;
  const index = diagram.actorOrder.indexOf(actorId);
  return index < 0 ? NO_ACTOR_COLOR : (ACTOR_COLORS[index % ACTOR_COLORS.length] as string);
}

/**
 * ID から決まる 5 x 5 の模様 (左右対称)。アイコンを指定していない登場人物に使う。
 * 同じ ID からは必ず同じ模様になる。結果は行ごとに並べた 25 個の on / off。
 */
export function identiconCells(seed: string): boolean[] {
  // FNV-1a (32 bit)
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  // 1 回かき混ぜて、似た ID でも模様が変わるようにする
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x2c1b3c6d) >>> 0;
  hash ^= hash >>> 12;
  const cells: boolean[] = [];
  for (let row = 0; row < 5; row++) {
    for (let column = 0; column < 5; column++) {
      const mirrored = column < 3 ? column : 4 - column;
      cells.push(((hash >>> (row * 3 + mirrored)) & 1) === 1);
    }
  }
  // 何も塗られない模様を避ける
  if (!cells.some(Boolean)) cells[12] = true;
  return cells;
}

function Identicon(props: { seed: string }): ReactNode {
  const cells = identiconCells(props.seed);
  return (
    <svg viewBox="0 0 7 7" aria-hidden="true">
      {cells.map((on, index) => on && <rect key={index} x={1 + (index % 5)} y={1 + Math.floor(index / 5)} width="1.03" height="1.03" />)}
    </svg>
  );
}

/** 登場人物のアイコン。名前は title と読み上げ用の名前に入れ、文字としては出さない。 */
export function ActorAvatar(props: { diagram: Diagram; actorId: Id | null; size?: number }): ReactNode {
  const { diagram, actorId, size = 20 } = props;
  const actor = actorId === null ? undefined : diagram.actors[actorId];
  const name = actor?.name ?? "未設定";
  const icon = actor?.icon ?? null;
  const style = { "--blc-actor": actorColorOf(diagram, actorId), width: size, height: size, fontSize: size } as CSSProperties;
  return (
    <span className={`blc-avatar${actor ? "" : " is-empty"}`} style={style} title={name} role="img" aria-label={name}>
      {!actor ? (
        <Icon name="person" />
      ) : icon === null ? (
        <Identicon seed={actor.id} />
      ) : icon.type === "emoji" ? (
        <span className="blc-avatar-emoji">{icon.value}</span>
      ) : icon.type === "symbol" ? (
        <Icon name={icon.name} />
      ) : (
        <img src={icon.url} alt="" />
      )}
    </span>
  );
}

export const actorCss = `
.blc-avatar { display: inline-flex; flex: none; align-items: center; justify-content: center; overflow: hidden; vertical-align: middle;
  border-radius: 22%; background: color-mix(in srgb, var(--blc-actor) 14%, #fff); color: var(--blc-actor); line-height: 1; }
.blc-avatar.is-empty { background: #eef0f4; }
.blc-avatar svg { width: 100%; height: 100%; fill: currentColor; }
.blc-avatar img { width: 100%; height: 100%; object-fit: cover; }
.blc-avatar .blc-icon { font-size: 0.72em; }
.blc-avatar-emoji { font-size: 0.66em; line-height: 1; }
`;

/** canvas に描く対象であることを示す属性 (React の型に無い)。 */
const DRAWABLE = { drawable: "" } as Record<string, string>;
const KIND_LABEL = { internal: "社内", external: "社外", system: "システム" } as const;

/** レーン表示の、行の左端に出す見出し。 */
export function LaneLabel(props: { diagram: Diagram; actorId: Id | null; width: number }): ReactNode {
  const { diagram, actorId } = props;
  const actor = actorId === null ? undefined : diagram.actors[actorId];
  return (
    <div className="blc-lane-label" data-node-id={laneNodeId(actorId)} style={{ width: props.width }} {...DRAWABLE}>
      <ActorAvatar diagram={diagram} actorId={actorId} size={28} />
      <span className="blc-lane-text">
        <strong>{actor?.name ?? "(未設定)"}</strong>
        {actor && <small>{KIND_LABEL[actor.kind]}</small>}
      </span>
    </div>
  );
}

/** レーンの見出しを canvas の子の中から探すための ID。ブロックの ID と重ならない形にする。 */
export function laneNodeId(actorId: Id | null): string {
  return `lane:${actorId ?? ""}`;
}
