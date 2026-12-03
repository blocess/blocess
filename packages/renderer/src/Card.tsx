/** ブロック 1 つ分の HTML。canvas の子として置き、HTML-in-Canvas で描く。 */
import { memo, useEffect, useState, type MouseEvent as ReactMouseEvent, type PointerEvent, type ReactNode } from "react";
import {
  summarizeBlock,
  type Block,
  type Diagram,
  type Duration,
  type Id,
  type Outcome,
  type TimeUnit,
  type Trigger,
} from "@blocess/core";
import { ActorAvatar } from "./actor.tsx";
import { Icon } from "./Icon.tsx";
import styles from "./styles.module.css";
import type { Intent } from "./intent.ts";

/** canvas に描く対象であることを示す属性。React の型に無いので、まとめて展開する。 */
export const drawable = { drawable: "" } as Record<string, string>;

export interface CardContext {
  diagram: Diagram;
  readOnly: boolean;
  emit(intent: Intent): void;
  toggle(blockId: Id): void;
  /** 成果の + の上で pointer が押された。click なら追加、drag なら接続になる。 */
  startHandle(event: PointerEvent, source: { outcomeId: Id } | { blockId: Id }, after: Id | undefined): void;
  /** まとめる対象に選ばれているブロック */
  selected: ReadonlySet<Id>;
  toggleSelect(blockId: Id): void;
  /** ブロックごとの、入力の抜けとボトルネック候補 */
  findings: ReadonlyMap<Id, { level: "warning" | "hint"; text: string }[]>;
  /** 成果の ID から文への対応。図が変わるたびに 1 回だけ作る。 */
  outcomeTexts: ReadonlyMap<Id, string>;
}

/*
 * 入力のたびに全カードを描き直さないための比較。
 * ctx の関数 (emit など) は作り直されない前提で、表示に使う値だけを比べる。
 */
function sameCommon(id: Id, a: CardContext, b: CardContext): boolean {
  if (a.readOnly !== b.readOnly || a.selected.has(id) !== b.selected.has(id)) return false;
  const fa = a.findings.get(id);
  const fb = b.findings.get(id);
  if (fa === fb) return true;
  return fa !== undefined && fb !== undefined && fa.length === fb.length && fa.every((f, i) => f.level === fb[i]?.level && f.text === fb[i]?.text);
}

function sameLeaf(a: { block: Block; ctx: CardContext }, b: { block: Block; ctx: CardContext }): boolean {
  if (a.block !== b.block || !sameCommon(a.block.id, a.ctx, b.ctx)) return false;
  const [x, y] = [a.ctx.diagram, b.ctx.diagram];
  if (x === y) return true;
  // ブロックの外から読むのは、登場人物、最後の 1 個かどうか、参照している成果の文だけ
  if (x.actors !== y.actors || x.actorOrder !== y.actorOrder) return false;
  if ((x.rootIds.length === 1) !== (y.rootIds.length === 1)) return false;
  return a.block.triggers.every(
    (t) => t.kind !== "outcome" || t.outcomeIds.every((id) => a.ctx.outcomeTexts.get(id) === b.ctx.outcomeTexts.get(id)),
  );
}

function sameParent(a: { block: Block; ctx: CardContext }, b: { block: Block; ctx: CardContext }): boolean {
  // 閉じた親の中身は子から導出するので、図が変わったら描き直す
  return a.block === b.block && a.ctx.diagram === b.ctx.diagram && sameCommon(a.block.id, a.ctx, b.ctx);
}

function sameFrameHead(
  a: { block: Block; width: number; ctx: CardContext },
  b: { block: Block; width: number; ctx: CardContext },
): boolean {
  return a.block === b.block && a.width === b.width && sameCommon(a.block.id, a.ctx, b.ctx);
}

/** 縮小したときに出す簡略表示。カードの大きさは変えず、中身の上に重ねる。 */
function Compact(props: { title: string; children?: ReactNode }): ReactNode {
  return (
    <div className={styles.compact} aria-hidden="true">
      <strong>{props.title || "(未入力)"}</strong>
      {props.children && <span>{props.children}</span>}
    </div>
  );
}

/** 選択中のブロックに出す印。押すと選択をやめる。選ぶときは、ブロックの何もない場所を押す (selectOnClick)。 */
function SelectButton(props: { blockId: Id; ctx: CardContext }): ReactNode {
  if (props.ctx.readOnly || !props.ctx.selected.has(props.blockId)) return null;
  return (
    <button
      type="button"
      className={`${styles.btn} ${styles.quiet} ${styles.select} ${styles.on}`}
      title="選択をやめる"
      aria-label="選択をやめる"
      aria-pressed={true}
      onClick={() => props.ctx.toggleSelect(props.blockId)}
    >
      <Icon name="check_box" />
    </button>
  );
}

/** 入力欄やボタンなど、押したときに自分の動きをするもの */
const INTERACTIVE = "input, textarea, select, button, a, label";

/** ブロックの何もない場所を押したら、まとめる対象として選ぶ (もう一度押すと外す)。 */
function selectOnClick(ctx: CardContext, blockId: Id): { onClick?(event: ReactMouseEvent<HTMLElement>): void } {
  if (ctx.readOnly) return {};
  return {
    onClick: (event) => {
      if ((event.target as Element).closest(INTERACTIVE)) return;
      // 文字をなぞって選んだあとの click では選ばない
      if (!(window.getSelection()?.isCollapsed ?? true)) return;
      ctx.toggleSelect(blockId);
    },
  };
}

/** 入力の抜けとボトルネック候補の印。内容は title に出す。 */
function FindingBadge(props: { blockId: Id; ctx: CardContext }): ReactNode {
  const list = props.ctx.findings.get(props.blockId);
  if (!list || list.length === 0) return null;
  const level = list.some((f) => f.level === "warning") ? "warning" : "hint";
  return (
    <span className={`${styles.finding} ${styles[level]}`} data-part="finding" title={list.map((f) => f.text).join("\n")} data-finding-count={list.length}>
      {list.length}
    </span>
  );
}

const KIND_LABEL = { schedule: "定期", external: "外部" } as const;

function outcomeLabel(ctx: CardContext, outcomeId: Id): string {
  return ctx.outcomeTexts.get(outcomeId) || "(未入力の成果)";
}

function Button(props: { icon: string; title: string; quiet?: boolean; className?: string | undefined; onClick(): void }): ReactNode {
  return (
    <button
      type="button"
      className={`${styles.btn}${props.quiet ? ` ${styles.quiet}` : ""} ${props.className ?? ""}`}
      title={props.title}
      aria-label={props.title}
      onClick={props.onClick}
    >
      <Icon name={props.icon} />
    </button>
  );
}

/** 担当者の入力欄。入力の途中で登場人物を登録しないよう、確定 (blur / Enter) まで手元で持つ。 */
function ActorInput(props: { name: string; readOnly: boolean; onCommit(name: string): void }): ReactNode {
  const [draft, setDraft] = useState(props.name);
  useEffect(() => setDraft(props.name), [props.name]);
  return (
    <input
      className={styles.text}
      list="blc-actors"
      placeholder="誰が"
      value={draft}
      readOnly={props.readOnly}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => draft.trim() !== props.name && props.onCommit(draft)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur();
      }}
    />
  );
}

function TriggerRow(props: {
  block: Block;
  trigger: Trigger;
  ctx: CardContext;
  /** 束ねる対象に選べる場合に渡す */
  pick?: { on: boolean; toggle(): void };
}): ReactNode {
  const { block, trigger, ctx } = props;
  const update = (patch: Extract<Intent, { type: "updateTrigger" }>["patch"]): void =>
    ctx.emit({ type: "updateTrigger", blockId: block.id, triggerId: trigger.id, patch });
  if (trigger.kind !== "outcome") {
    return (
      <div className={styles.row} data-trigger-id={trigger.id}>
        {ctx.readOnly ? (
          <span className={styles.muted}>{KIND_LABEL[trigger.kind]}</span>
        ) : (
          <select value={trigger.kind} onChange={(e) => update({ kind: e.target.value as "schedule" | "external" })}>
            <option value="schedule">定期</option>
            <option value="external">外部</option>
          </select>
        )}
        <input
          className={styles.text}
          placeholder={trigger.kind === "schedule" ? "例: 数ヶ月に一度" : "例: 問い合わせが来たら"}
          value={trigger.text}
          readOnly={ctx.readOnly}
          onChange={(e) => update({ text: e.target.value })}
        />
        {!ctx.readOnly && (
          <Button
            quiet
            icon="close"
            title="この「いつ」を消す"
            onClick={() => ctx.emit({ type: "removeTrigger", blockId: block.id, triggerId: trigger.id })}
          />
        )}
      </div>
    );
  }
  return (
    <div className={styles.row} data-trigger-id={trigger.id}>
      {props.pick && (
        <input
          type="checkbox"
          className={styles.pick}
          title="束ねる対象に選ぶ"
          aria-label="束ねる対象に選ぶ"
          checked={props.pick.on}
          onChange={props.pick.toggle}
        />
      )}
      <span className={styles.static}>
        {trigger.outcomeIds.length === 0 ? (
          <span className={styles.muted}>参照先の成果がありません</span>
        ) : (
          trigger.outcomeIds.map((id) => `「${outcomeLabel(ctx, id)}」`).join(" と ") +
          (trigger.outcomeIds.length > 1 ? " がすべてそろったあと" : " のあと")
        )}
        {!ctx.readOnly && trigger.outcomeIds.length > 1 && (
          <button
            type="button"
            className={`${styles.link} ${styles.unbundle}`}
            onClick={() => ctx.emit({ type: "unbundleTrigger", blockId: block.id, triggerId: trigger.id })}
          >
            束ねを解く
          </button>
        )}
        <input
          placeholder="条件 (例: 6ヶ月後)"
          value={trigger.condition}
          readOnly={ctx.readOnly}
          style={{ width: "100%" }}
          onChange={(e) => update({ condition: e.target.value })}
        />
      </span>
      {!ctx.readOnly && (
        <Button
          quiet
          icon="close"
          title="このつながりを消す"
          onClick={() =>
            trigger.outcomeIds.length === 0
              ? ctx.emit({ type: "removeTrigger", blockId: block.id, triggerId: trigger.id })
              : trigger.outcomeIds.forEach((outcomeId) =>
                  ctx.emit({ type: "disconnect", blockId: block.id, triggerId: trigger.id, outcomeId }),
                )
          }
        />
      )}
    </div>
  );
}

/** 成果の右端の +。押すと次のブロック、引きずると既存のブロックへの接続。 */
function Handle(props: {
  ctx: CardContext;
  source: { outcomeId: Id } | { blockId: Id };
  after?: Id;
}): ReactNode {
  if (props.ctx.readOnly) return null;
  const outcomeId = "outcomeId" in props.source ? props.source.outcomeId : undefined;
  return (
    <button
      type="button"
      className={`${styles.btn} ${styles.handle}`}
      title="次のブロックを追加 (引きずると既存のブロックにつなぐ)"
      aria-label="次のブロックを追加"
      data-outcome-id={outcomeId}
      onPointerDown={(event) => props.ctx.startHandle(event, props.source, props.after)}
    >
      <Icon name="add" />
    </button>
  );
}

/** 末端のブロック。4 項目をその場で編集する。 */
export const LeafCard = memo(function LeafCard(props: { block: Block; ctx: CardContext }): ReactNode {
  const { block, ctx } = props;
  const { diagram, readOnly, emit } = ctx;
  const actorName = block.actorId === null ? "" : (diagram.actors[block.actorId]?.name ?? "");
  const canRemove = !(block.parentId === null && diagram.rootIds.length === 1);
  // 束ねる対象に選んだ「いつ」。消えたものは数えない。
  const [picked, setPicked] = useState<ReadonlySet<Id>>(new Set());
  const bundleable = block.triggers.filter((t) => t.kind === "outcome" && t.outcomeIds.length > 0);
  const pickedIds = bundleable.filter((t) => picked.has(t.id)).map((t) => t.id);
  const pickFor = (trigger: Trigger) =>
    readOnly || bundleable.length < 2 || !bundleable.includes(trigger)
      ? {}
      : {
          pick: {
            on: picked.has(trigger.id),
            toggle: () =>
              setPicked((previous) => {
                const next = new Set(previous);
                if (!next.delete(trigger.id)) next.add(trigger.id);
                return next;
              }),
          },
        };
  return (
    <div
      className={`${styles.card}${ctx.selected.has(block.id) ? ` ${styles.selected}` : ""}`}
      data-part="card"
      data-selected={ctx.selected.has(block.id) ? "" : undefined}
      data-node-id={block.id}
      data-block-id={block.id}
      {...drawable}
      {...selectOnClick(ctx, block.id)}
    >
      <div className={styles.head}>
        <input
          className={styles.name}
          data-part="name"
          placeholder="名前 (任意)"
          value={block.name}
          readOnly={readOnly}
          onChange={(e) => emit({ type: "updateBlock", blockId: block.id, patch: { name: e.target.value } })}
        />
        <SelectButton blockId={block.id} ctx={ctx} />
        <FindingBadge blockId={block.id} ctx={ctx} />
        {!readOnly && (
          <>
            <Button quiet icon="account_tree" title="中を開く (分解)" onClick={() => emit({ type: "decompose", blockId: block.id })} />
            {canRemove && (
              <Button quiet icon="close" title="ブロックを消す" onClick={() => emit({ type: "removeBlock", blockId: block.id })} />
            )}
          </>
        )}
      </div>

      <div className={`${styles.label} ${styles.whenLabel}`}>いつ</div>
      <div className={styles.when}>
        {block.triggers.map((trigger) => (
          <TriggerRow key={trigger.id} block={block} trigger={trigger} ctx={ctx} {...pickFor(trigger)} />
        ))}
        {block.triggers.length === 0 && <div className={`${styles.row} ${styles.muted}`}>未設定</div>}
        {pickedIds.length >= 2 && (
          <button
            type="button"
            className={styles.link}
            onClick={() => {
              emit({ type: "bundleTriggers", blockId: block.id, triggerIds: pickedIds });
              setPicked(new Set());
            }}
          >
            選んだ {pickedIds.length} 件を束ねる (すべてそろったら)
          </button>
        )}
      </div>
      {!readOnly && (
        <Button
          className={styles.addTrigger}
          icon="add"
          title="「いつ」を追加 (定期・外部の出来事)"
          onClick={() => emit({ type: "addTrigger", blockId: block.id, kind: "schedule" })}
        />
      )}

      <div className={`${styles.label} ${styles.whoLabel}`}>誰が</div>
      <div className={`${styles.row} ${styles.who}`}>
        <ActorAvatar diagram={diagram} actorId={block.actorId} size={20} />
        <ActorInput
          name={actorName}
          readOnly={readOnly}
          onCommit={(name) => emit({ type: "setActorByName", blockId: block.id, name })}
        />
      </div>

      <div className={`${styles.label} ${styles.whatLabel}`}>何を</div>
      <textarea
        className={styles.what}
        placeholder="何を"
        value={block.what}
        readOnly={readOnly}
        onChange={(e) => emit({ type: "updateBlock", blockId: block.id, patch: { what: e.target.value } })}
      />

      <div className={`${styles.label} ${styles.outcomeLabel}`}>成果</div>
      <div className={styles.outcomes}>
        {block.outcomes.map((outcome) => (
          <OutcomeRow key={outcome.id} outcome={outcome} ctx={ctx} />
        ))}
        {block.outcomes.length === 0 && (
          <div className={`${styles.row} ${styles.muted}`}>
            未設定
            <Handle ctx={ctx} source={{ blockId: block.id }} />
          </div>
        )}
        {!readOnly && (
          <button type="button" className={styles.link} onClick={() => emit({ type: "addOutcome", blockId: block.id })}>
            成果を追加
          </button>
        )}
      </div>
      <div className={styles.detailsArea}>
        <Details block={block} ctx={ctx} />
      </div>
      <Compact title={block.name.trim() || block.what.trim()}>
        {block.actorId !== null && (
          <>
            <ActorAvatar diagram={diagram} actorId={block.actorId} size={30} />
            {actorName}
          </>
        )}
      </Compact>
    </div>
  );
}, sameLeaf);

/** 成果 1 件。渡し先は、決めてあるか「→」を押したときだけ 2 行目に出す。 */
function OutcomeRow(props: { outcome: Outcome; ctx: CardContext }): ReactNode {
  const { outcome, ctx } = props;
  const { diagram, readOnly, emit } = ctx;
  const [choosing, setChoosing] = useState(false);
  const recipient = outcome.recipientActorId === null ? undefined : diagram.actors[outcome.recipientActorId];
  return (
    <>
      <div className={styles.row} data-anchor-outcome={outcome.id}>
        <input
          className={styles.text}
          placeholder="成果"
          value={outcome.text}
          readOnly={readOnly}
          onChange={(e) => emit({ type: "updateOutcome", outcomeId: outcome.id, text: e.target.value })}
        />
        {!readOnly && (
          <>
            {!recipient && <Button quiet icon="arrow_forward" title="渡し先を決める" onClick={() => setChoosing(!choosing)} />}
            <Button quiet icon="close" title="この成果を消す" onClick={() => emit({ type: "removeOutcome", outcomeId: outcome.id })} />
          </>
        )}
        <Handle ctx={ctx} source={{ outcomeId: outcome.id }} />
      </div>
      {(recipient || (choosing && !readOnly)) && (
        <div className={`${styles.row} ${styles.recipient}`}>
          <Icon name="arrow_forward" className={styles.muted} />
          {readOnly ? (
            <span className={styles.static}>{recipient?.name}</span>
          ) : (
            <select
              aria-label="渡し先"
              value={outcome.recipientActorId ?? ""}
              onChange={(e) => {
                emit({ type: "setOutcomeRecipient", outcomeId: outcome.id, actorId: e.target.value === "" ? null : e.target.value });
                setChoosing(false);
              }}
            >
              <option value="">(渡し先なし)</option>
              {diagram.actorOrder.map((id) => (
                <option key={id} value={id}>
                  {diagram.actors[id]?.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
    </>
  );
}

const UNITS: [TimeUnit, string][] = [
  ["minute", "分"],
  ["hour", "時間"],
  ["day", "日"],
  ["week", "週"],
  ["month", "ヶ月"],
];
const durationText = (d: Duration): string => `${d.value}${UNITS.find(([unit]) => unit === d.unit)?.[1] ?? ""}`;

/** 数値と単位の入力欄。数値を空にすると未設定に戻る。 */
function DurationInput(props: {
  label: string;
  value: Duration | null;
  defaultUnit: TimeUnit;
  readOnly: boolean;
  onChange(value: Duration | null): void;
}): ReactNode {
  // 数値が空の間も、選んだ単位を覚えておく
  const [unit, setUnit] = useState<TimeUnit>(props.value?.unit ?? props.defaultUnit);
  useEffect(() => {
    if (props.value) setUnit(props.value.unit);
  }, [props.value]);
  return (
    <div className={styles.row}>
      <span className={styles.fieldLabel}>{props.label}</span>
      <input
        type="number"
        min={0}
        step="any"
        className={styles.num}
        aria-label={props.label}
        value={props.value?.value ?? ""}
        readOnly={props.readOnly}
        onChange={(e) => {
          const value = e.target.valueAsNumber;
          if (e.target.value === "") props.onChange(null);
          else if (Number.isFinite(value) && value >= 0) props.onChange({ value, unit });
        }}
      />
      <select
        aria-label={`${props.label}の単位`}
        value={unit}
        disabled={props.readOnly}
        onChange={(e) => {
          const next = e.target.value as TimeUnit;
          setUnit(next);
          if (props.value) props.onChange({ value: props.value.value, unit: next });
        }}
      >
        {UNITS.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** 任意の 6 項目 (所要時間、待ち時間、費用、課題、道具・資料、メモ)。閉じている間は、入力済みの項目だけ 1 行で示す。 */
function Details(props: { block: Block; ctx: CardContext }): ReactNode {
  const { block, ctx } = props;
  const { readOnly, emit } = ctx;
  const [open, setOpen] = useState(false);
  const update = (patch: Extract<Intent, { type: "updateBlock" }>["patch"]): void =>
    emit({ type: "updateBlock", blockId: block.id, patch });
  const summary = [
    block.duration && `所要 ${durationText(block.duration)}`,
    block.waitTime && `待ち ${durationText(block.waitTime)}`,
    block.cost !== null && `${block.cost.toLocaleString("ja-JP")}円`,
    block.issue.trim() !== "" && "課題あり",
    block.resources.length > 0 && `資料 ${block.resources.length}`,
    block.note.trim() !== "" && "メモあり",
  ].filter(Boolean);
  return (
    <>
      <button type="button" className={`${styles.link} ${styles.detailsToggle}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? "keyboard_arrow_down" : "keyboard_arrow_right"} />
        詳細{!open && summary.length > 0 ? `: ${summary.join(" / ")}` : ""}
      </button>
      {open && (
        <div className={styles.details}>
          <DurationInput label="所要時間" value={block.duration} defaultUnit="minute" readOnly={readOnly} onChange={(duration) => update({ duration })} />
          <DurationInput label="待ち時間" value={block.waitTime} defaultUnit="day" readOnly={readOnly} onChange={(waitTime) => update({ waitTime })} />
          <div className={styles.row}>
            <span className={styles.fieldLabel}>費用</span>
            <input
              type="number"
              min={0}
              step="any"
              className={styles.num}
              aria-label="費用"
              value={block.cost ?? ""}
              readOnly={readOnly}
              onChange={(e) => {
                const value = e.target.valueAsNumber;
                if (e.target.value === "") update({ cost: null });
                else if (Number.isFinite(value) && value >= 0) update({ cost: value });
              }}
            />
            <span className={styles.muted}>円</span>
          </div>
          <div className={styles.label}>課題</div>
          <textarea
            placeholder="課題 (例: 差し戻しが多い)"
            value={block.issue}
            readOnly={readOnly}
            onChange={(e) => update({ issue: e.target.value })}
          />
          <div className={styles.label}>道具・資料</div>
          {block.resources.map((resource) => (
            <div className={styles.row} key={resource.id}>
              <input
                className={styles.text}
                placeholder="名前"
                value={resource.name}
                readOnly={readOnly}
                onChange={(e) =>
                  emit({ type: "updateResource", blockId: block.id, resourceId: resource.id, patch: { name: e.target.value } })
                }
              />
              <input
                className={styles.text}
                placeholder="URL (任意)"
                value={resource.url}
                readOnly={readOnly}
                onChange={(e) =>
                  emit({ type: "updateResource", blockId: block.id, resourceId: resource.id, patch: { url: e.target.value } })
                }
              />
              {!readOnly && (
                <Button
                  quiet
                  icon="close"
                  title="この道具・資料を消す"
                  onClick={() => emit({ type: "removeResource", blockId: block.id, resourceId: resource.id })}
                />
              )}
            </div>
          ))}
          {block.resources.length === 0 && readOnly && <div className={`${styles.row} ${styles.muted}`}>未設定</div>}
          {!readOnly && (
            <button type="button" className={styles.link} onClick={() => emit({ type: "addResource", blockId: block.id })}>
              道具・資料を追加
            </button>
          )}
          <div className={styles.label}>メモ</div>
          <textarea placeholder="メモ" value={block.note} readOnly={readOnly} onChange={(e) => update({ note: e.target.value })} />
        </div>
      )}
    </>
  );
}

function minutesLabel(minutes: number): string {
  if (minutes < 60) return `${minutes}分`;
  const hours = minutes / 60;
  return Number.isInteger(hours) ? `${hours}時間` : `${hours.toFixed(1)}時間`;
}

/** 閉じた親。中身は子から導出した要約 (誰が・成果・合計) で、入力できるのは名前だけ。「いつ」は出さない。 */
export const ParentCard = memo(function ParentCard(props: { block: Block; ctx: CardContext }): ReactNode {
  const { block, ctx } = props;
  const { diagram, readOnly, emit } = ctx;
  const summary = summarizeBlock(diagram, block.id);
  const { durationMinutes, waitMinutes, cost } = summary.totals;
  const totals = [
    durationMinutes !== null && `所要 ${minutesLabel(durationMinutes)}`,
    waitMinutes !== null && `待ち ${minutesLabel(waitMinutes)}`,
    cost !== null && `${cost.toLocaleString("ja-JP")}円`,
  ].filter(Boolean);
  return (
    <div
      className={`${styles.card} ${styles.parent}${totals.length > 0 ? ` ${styles.withTotals}` : ""}${ctx.selected.has(block.id) ? ` ${styles.selected}` : ""}`}
      data-part="card"
      data-parent=""
      data-selected={ctx.selected.has(block.id) ? "" : undefined}
      data-node-id={block.id}
      data-block-id={block.id}
      {...drawable}
      {...selectOnClick(ctx, block.id)}
    >
      <div className={styles.head}>
        <input
          className={styles.name}
          data-part="name"
          placeholder="業務の名前"
          value={block.name}
          readOnly={readOnly}
          onChange={(e) => emit({ type: "updateBlock", blockId: block.id, patch: { name: e.target.value } })}
        />
        <SelectButton blockId={block.id} ctx={ctx} />
        <FindingBadge blockId={block.id} ctx={ctx} />
        <Button icon="unfold_more" title="開く" onClick={() => ctx.toggle(block.id)} />
      </div>
      <div className={`${styles.label} ${styles.whoLabel}`}>誰が</div>
      <div className={`${styles.actors} ${styles.who}`}>
        {summary.actorIds.map((id) => (
          <ActorAvatar key={id} diagram={diagram} actorId={id} size={24} />
        ))}
        {summary.actorIds.length === 0 && <span className={styles.muted}>未設定</span>}
      </div>
      <div className={`${styles.label} ${styles.outcomeLabel}`}>成果</div>
      <div className={styles.outcomes}>
        {summary.outgoing.map(({ outcome }: { outcome: Outcome }) => (
          <div className={styles.row} key={outcome.id} data-anchor-outcome={outcome.id}>
            <span className={styles.static}>{outcome.text || "(未入力の成果)"}</span>
            <Handle ctx={ctx} source={{ outcomeId: outcome.id }} after={block.id} />
          </div>
        ))}
        {summary.outgoing.length === 0 && <div className={`${styles.row} ${styles.muted}`}>未設定</div>}
      </div>
      {totals.length > 0 && <div className={`${styles.label} ${styles.totals}`}>{totals.join(" / ")}</div>}
      <Compact title={block.name.trim()}>
        {summary.actorIds.map((id) => (
          <ActorAvatar key={id} diagram={diagram} actorId={id} size={30} />
        ))}
      </Compact>
    </div>
  );
}, sameParent);

/** 開いた親の見出し。枠そのものは canvas に直接描く。 */
export const FrameHead = memo(function FrameHead(props: { block: Block; width: number; ctx: CardContext }): ReactNode {
  const { block, ctx } = props;
  return (
    <div
      className={`${styles.frameHead}${ctx.selected.has(block.id) ? ` ${styles.selected}` : ""}`}
      data-part="frame-head"
      data-selected={ctx.selected.has(block.id) ? "" : undefined}
      data-node-id={block.id}
      style={{ width: props.width }} {...drawable} {...selectOnClick(ctx, block.id)}>
      <input
        className={styles.name}
          data-part="name"
        placeholder="業務の名前"
        value={block.name}
        readOnly={ctx.readOnly}
        onChange={(e) => ctx.emit({ type: "updateBlock", blockId: block.id, patch: { name: e.target.value } })}
      />
      <SelectButton blockId={block.id} ctx={ctx} />
      <FindingBadge blockId={block.id} ctx={ctx} />
      {!ctx.readOnly && (
        <Button quiet icon="ungroup" title="解除 (親だけを消して子を外に出す)" onClick={() => ctx.emit({ type: "ungroup", blockId: block.id })} />
      )}
      <Button icon="unfold_less" title="閉じる" onClick={() => ctx.toggle(block.id)} />
    </div>
  );
}, sameFrameHead);
