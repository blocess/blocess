// この package を source のまま読み込む project でも、virtual:icon-catalog の型が見えるようにする
/// <reference path="./icon-catalog.d.ts" />
/** 登場人物の一覧。名前、種別 (社内・社外・システム)、並び順 (handle を引きずる) を変える。並び順はレーンとアイコンの色の順になる。 */
import { Fragment, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  CoreError,
  addActor,
  moveActor,
  removeActor,
  updateActor,
  type Actor,
  type ActorIcon,
  type ActorKind,
  type Diagram,
  type Id,
  type IdGenerator,
} from "@blocess/core";
import { ActorAvatar, Icon } from "@blocess/renderer";

const KINDS: [ActorKind, string][] = [
  ["internal", "社内"],
  ["external", "社外"],
  ["system", "システム"],
];

type IconMode = "auto" | ActorIcon["type"];
const ICON_MODES: [IconMode, string][] = [
  ["auto", "自動"],
  ["emoji", "emoji"],
  ["symbol", "Material Symbols"],
  ["image", "画像"],
];
/** 画像は、この大きさの正方形に縮めて図の中に保存する */
const ICON_IMAGE_SIZE = 64;
/** canvas に描く対象であることを示す属性 (React の型に無い)。 */
const DRAWABLE = { drawable: "" } as Record<string, string>;

/** 一覧に一度に出す Material Symbols の数。これより多いときは検索で絞り込んでもらう。 */
const SYMBOL_LIMIT = 300;
type Catalog = typeof import("virtual:icon-catalog");

/** emoji か Material Symbols を、検索しながら一覧から選ぶ。 */
function IconPicker(props: { mode: "emoji" | "symbol"; catalog: Catalog | null; selected: string; onSelect(value: string): void }) {
  const { mode, catalog, selected, onSelect } = props;
  const [query, setQuery] = useState("");
  const word = query.trim().toLowerCase();
  const sections = useMemo((): { name: string; items: [value: string, label: string][]; rest: number }[] => {
    if (!catalog) return [];
    if (mode === "symbol") {
      const key = word.replaceAll(" ", "_");
      const found = catalog.symbols.filter((name) => name.includes(key));
      // 選んでいるアイコンは、絞り込んでいない間は先頭に出す
      const ordered = key === "" && found.includes(selected) ? [selected, ...found.filter((name) => name !== selected)] : found;
      return [{ name: "", items: ordered.slice(0, SYMBOL_LIMIT).map((name) => [name, name]), rest: Math.max(0, ordered.length - SYMBOL_LIMIT) }];
    }
    return catalog.emojiGroups
      .map((group) => ({
        name: group.name,
        items: group.items.filter(([, , keywords]) => keywords.includes(word)).map(([emoji, label]): [string, string] => [emoji, label]),
        rest: 0,
      }))
      .filter((group) => group.items.length > 0);
  }, [catalog, mode, word, selected]);
  const label = mode === "emoji" ? "emoji" : "Material Symbols";

  return (
    <div className="icon-picker">
      <input
        type="search"
        value={query}
        autoFocus
        aria-label={`${label} を検索`}
        placeholder={mode === "emoji" ? "検索 (例: ビル)" : "検索 (例: support)"}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="icon-grid" role="listbox" aria-label={`${label} の一覧`}>
        {!catalog ? (
          <p>読み込み中...</p>
        ) : sections.length === 0 || sections.every((section) => section.items.length === 0) ? (
          <p>「{query.trim()}」に合うアイコンは見つかりません</p>
        ) : (
          sections.map((section) => (
            <Fragment key={section.name}>
              {section.name && <h3>{section.name}</h3>}
              <div className="icon-grid-cells">
                {section.items.map(([value, name]) => (
                  <button
                    key={value}
                    type="button"
                    role="option"
                    title={name}
                    aria-label={name}
                    aria-selected={value === selected}
                    onClick={() => onSelect(value)}
                  >
                    {mode === "symbol" ? <Icon name={value} /> : value}
                  </button>
                ))}
              </div>
              {section.rest > 0 && <p>ほかに {section.rest} 件あります。検索で絞り込んでください。</p>}
            </Fragment>
          ))
        )}
      </div>
    </div>
  );
}

/** 画像を中央で正方形に切り、小さくして data URL にする。 */
async function toIconDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = ICON_IMAGE_SIZE;
  canvas.height = ICON_IMAGE_SIZE;
  const side = Math.min(bitmap.width, bitmap.height);
  canvas
    .getContext("2d")
    ?.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, ICON_IMAGE_SIZE, ICON_IMAGE_SIZE);
  bitmap.close();
  return canvas.toDataURL("image/webp", 0.85);
}

/** 登場人物 1 人分の、アイコンを変える dialog。「決定」を押すまで図は変えない。 */
function ActorStyleDialog(props: { diagram: Diagram; actor: Actor; onChange(next: Diagram): void; onClose(): void }) {
  const { diagram, actor } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  const [mode, setMode] = useState<IconMode>(actor.icon?.type ?? "auto");
  // 種類を切り替えても、それぞれで選んだものを残す
  const [emoji, setEmoji] = useState(actor.icon?.type === "emoji" ? actor.icon.value : "");
  const [symbol, setSymbol] = useState(actor.icon?.type === "symbol" ? actor.icon.name : "");
  const [image, setImage] = useState(actor.icon?.type === "image" ? actor.icon.url : "");
  const [error, setError] = useState("");

  // 一覧の元データは大きいので、この dialog を開いたときに読み込む
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  useEffect(() => {
    let alive = true;
    void import("virtual:icon-catalog").then((loaded) => {
      if (alive) setCatalog(loaded);
    });
    return () => {
      alive = false;
    };
  }, []);

  /** 今の入力から決まるアイコン。入力が足りない間は undefined。 */
  const icon: ActorIcon | null | undefined =
    mode === "auto"
      ? null
      : mode === "emoji"
        ? emoji !== ""
          ? { type: "emoji", value: emoji }
          : undefined
        : mode === "symbol"
          ? symbol !== ""
            ? { type: "symbol", name: symbol }
            : undefined
          : image !== ""
            ? { type: "image", url: image }
            : undefined;
  /** 見本と保存に使う、変えた後の図。入力が受け付けられないものなら null。 */
  const next = useMemo(() => {
    try {
      return updateActor(diagram, actor.id, { icon: icon ?? null });
    } catch (e) {
      if (!(e instanceof CoreError)) throw e;
      return null;
    }
    // icon は毎回作り直すので、中身で比べる
  }, [diagram, actor.id, JSON.stringify(icon ?? null)]);
  const preview = next ?? diagram;

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    toIconDataUrl(file).then(
      (url) => {
        setImage(url);
        setError("");
      },
      () => setError("画像として読み込めませんでした (PNG、JPEG、WebP、GIF を選んでください)"),
    );
  };

  return (
    <dialog ref={ref} className="dialog actor-style" aria-label={`${actor.name} のアイコン`} onClose={props.onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (icon === undefined || next === null) return;
          props.onChange(next);
          ref.current?.close();
        }}
      >
        <div className="actor-style-head">
          <ActorAvatar diagram={preview} actorId={actor.id} size={64} />
          <h2>{actor.name}</h2>
        </div>
        <div className="actor-style-tabs" role="radiogroup" aria-label="アイコンの種類">
          {ICON_MODES.map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => setMode(value)}>
              {label}
            </button>
          ))}
        </div>
        <div className="actor-style-body">
          {mode === "auto" && <p>ID から決まる模様を使います。</p>}
          {(mode === "emoji" || mode === "symbol") && (
            <IconPicker
              key={mode}
              mode={mode}
              catalog={catalog}
              selected={mode === "emoji" ? emoji : symbol}
              onSelect={mode === "emoji" ? setEmoji : setSymbol}
            />
          )}
          {mode === "image" && (
            <>
              <button type="button" onClick={() => fileRef.current?.click()}>
                <Icon name="image" />
                画像を選ぶ
              </button>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden aria-label="アイコンの画像" onChange={onFile} />
              <p>正方形に切り、{ICON_IMAGE_SIZE}px に縮めて保存します。</p>
            </>
          )}
        </div>
        {error && <p className="banner is-error">{error}</p>}
        <div className="dialog-foot">
          <button type="button" onClick={() => ref.current?.close()}>
            <Icon name="close" />
            キャンセル
          </button>
          <button type="submit" className="is-primary" disabled={icon === undefined || next === null}>
            <Icon name="check" />
            決定
          </button>
        </div>
      </form>
    </dialog>
  );
}

interface Props {
  diagram: Diagram;
  ids: IdGenerator;
  onChange(next: Diagram): void;
  onClose(): void;
}

/** 名前の入力欄。重複などで確定できなければ元の名前に戻す。 */
function NameInput(props: { name: string; onCommit(name: string): void }) {
  const [draft, setDraft] = useState(props.name);
  useEffect(() => setDraft(props.name), [props.name]);
  return (
    <input
      value={draft}
      aria-label="登場人物の名前"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft.trim() !== props.name) props.onCommit(draft);
        setDraft(props.name);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
      }}
    />
  );
}

export function ActorDialog({ diagram, ids, onChange, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ActorKind>("internal");
  const [error, setError] = useState("");
  /** アイコンを変えている登場人物 */
  const [styling, setStyling] = useState<Id | null>(null);
  useEffect(() => ref.current?.showModal(), []);
  const stylingActor = styling === null ? undefined : diagram.actors[styling];

  /** 引きずって並び替えている登場人物 */
  const [dragging, setDragging] = useState<Id | null>(null);
  /**
   * 一覧は HTML-in-Canvas で描く。行は canvas の子で、canvas に描いた位置がそのまま当たり判定になる。
   * 同じ行を 2 回描けるので、引きずっている行の写し (ghost) を、要素を複製せずに出せる。
   */
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** 引きずっている行。grabY は行の上端から pointer までの距離、pointerY は canvas の上端からの位置。 */
  const drag = useRef<{ id: Id; grabY: number; pointerY: number } | null>(null);
  const latest = useRef({ diagram, onChange });
  latest.current = { diagram, onChange };
  const hasActors = diagram.actorOrder.length > 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
    canvas.onpaint = () => {
      const dpr = window.devicePixelRatio;
      const rows = [...canvas.children] as HTMLElement[];
      const width = canvas.clientWidth;
      const height = rows.reduce((sum, row) => sum + row.offsetHeight, 0);
      // canvas は中身に合わせて伸びないので、行の高さの合計に合わせる
      if (canvas.style.height !== `${height}px`) canvas.style.height = `${height}px`;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      ctx.reset();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const current = drag.current;
      let y = 0;
      let lifted: { row: HTMLElement; slot: number } | null = null;
      rows.forEach((row, index) => {
        if (index > 0) {
          ctx.fillStyle = "#cfd5df";
          ctx.fillRect(0, y, width, 1);
        }
        if (current && row.dataset.actorId === current.id) lifted = { row, slot: y };
        else ctx.drawElementImage(row, 0, y, row.offsetWidth, row.offsetHeight);
        y += row.offsetHeight;
      });
      if (!lifted || !current) return;
      const { row, slot } = lifted as { row: HTMLElement; slot: number };
      // 元の場所には薄く描き、pointer の位置に半透明の ghost を重ねる。
      // 最後に描いた位置が当たり判定になるので、ghost を後に描く。
      ctx.fillStyle = "#eef3fb";
      ctx.fillRect(0, slot + 1, width, row.offsetHeight - 1);
      ctx.globalAlpha = 0.25;
      ctx.drawElementImage(row, 0, slot, row.offsetWidth, row.offsetHeight);
      const ghostY = Math.max(0, Math.min(height - row.offsetHeight, current.pointerY - current.grabY));
      ctx.globalAlpha = 0.75;
      ctx.shadowColor = "rgb(31 39 51 / 0.3)";
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, ghostY, width, row.offsetHeight);
      ctx.shadowColor = "transparent";
      ctx.drawElementImage(row, 0, ghostY, row.offsetWidth, row.offsetHeight);
    };
    // canvas の子は canvas の幅に合わせて広がらないので、幅を渡す
    const resize = new ResizeObserver(() => {
      canvas.style.setProperty("--actor-row-width", `${canvas.clientWidth}px`);
      canvas.requestPaint();
    });
    resize.observe(canvas);
    return () => {
      resize.disconnect();
      canvas.onpaint = null;
    };
  }, [hasActors]);
  // 並び順や行の中身が変わったら描き直す
  useEffect(() => canvasRef.current?.requestPaint());

  useEffect(() => {
    if (dragging === null) return;
    const onMove = (event: PointerEvent) => {
      const canvas = canvasRef.current;
      if (!canvas || !drag.current) return;
      const { diagram: current, onChange: change } = latest.current;
      const pointerY = event.clientY - canvas.getBoundingClientRect().top;
      drag.current.pointerY = pointerY;
      // pointer がある行の位置へ動かす (一覧より上なら先頭、下なら末尾)。
      // 引きずっている行の当たり判定は ghost に付いて動くので、行の高さから数える。
      const rows = [...canvas.children] as HTMLElement[];
      let bottom = 0;
      let to = rows.findIndex((row) => pointerY < (bottom += row.offsetHeight));
      if (to < 0) to = rows.length - 1;
      if (to !== current.actorOrder.indexOf(dragging)) change(moveActor(current, dragging, to));
      canvas.requestPaint();
    };
    const onEnd = () => {
      drag.current = null;
      setDragging(null);
      canvasRef.current?.requestPaint();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
    };
  }, [dragging]);

  const apply = (change: () => Diagram): boolean => {
    try {
      onChange(change());
      setError("");
      return true;
    } catch (e) {
      if (!(e instanceof CoreError)) throw e;
      setError(e.message);
      return false;
    }
  };
  const usage = (actorId: Id): number =>
    Object.values(diagram.blocks).filter(
      (block) => block.actorId === actorId || block.outcomes.some((o) => o.recipientActorId === actorId),
    ).length;

  return (
    <>
    <dialog ref={ref} className="dialog" onClose={onClose}>
      <h2>登場人物</h2>
      <form
        className="dialog-create"
        onSubmit={(event) => {
          event.preventDefault();
          if (apply(() => addActor(diagram, ids, { name, kind }).diagram)) setName("");
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="名前 (例: 営業担当者)" aria-label="追加する登場人物の名前" />
        <select value={kind} onChange={(e) => setKind(e.target.value as ActorKind)} aria-label="追加する登場人物の種別">
          {KINDS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button type="submit" className="is-primary" disabled={name.trim() === ""}>
          <Icon name="add" />
          追加
        </button>
      </form>
      {error && <p className="banner is-error">{error}</p>}
      {diagram.actorOrder.length === 0 ? (
        <p className="app-message">登場人物はまだいません。ブロックの「誰が」に名前を入れても登録されます。</p>
      ) : (
        <div className="dialog-items">
          <canvas ref={canvasRef} className={`actor-canvas${dragging === null ? "" : " is-dragging"}`} content="drawable" role="list">
          {diagram.actorOrder.map((id, index) => {
            const actor = diagram.actors[id];
            if (!actor) return null;
            const used = usage(id);
            return (
              <div key={id} className="actor-row" role="listitem" data-actor-id={id} {...DRAWABLE}>
                <button
                  type="button"
                  className="actor-handle"
                  title="引きずって並び替える (上下の矢印 key でも動かせます)"
                  aria-label={`${actor.name} を並び替える`}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.preventDefault();
                    event.currentTarget.focus();
                    const row = event.currentTarget.closest(".actor-row");
                    const canvas = canvasRef.current;
                    if (!row || !canvas) return;
                    drag.current = {
                      id,
                      grabY: event.clientY - row.getBoundingClientRect().top,
                      pointerY: event.clientY - canvas.getBoundingClientRect().top,
                    };
                    setDragging(id);
                  }}
                  onKeyDown={(event) => {
                    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
                    const to = index + step;
                    if (step === 0 || to < 0 || to >= diagram.actorOrder.length) return;
                    event.preventDefault();
                    apply(() => moveActor(diagram, id, to));
                  }}
                >
                  <Icon name="drag_indicator" />
                </button>
                <button
                  type="button"
                  className="actor-avatar-button"
                  title="アイコンを変える"
                  aria-label={`${actor.name} のアイコンを変える`}
                  onClick={() => setStyling(id)}
                >
                  <ActorAvatar diagram={diagram} actorId={id} size={28} />
                </button>
                <NameInput name={actor.name} onCommit={(next) => apply(() => updateActor(diagram, id, { name: next }))} />
                <select
                  value={actor.kind}
                  aria-label="種別"
                  onChange={(e) => apply(() => updateActor(diagram, id, { kind: e.target.value as ActorKind }))}
                >
                  {KINDS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="is-danger"
                  onClick={() => {
                    if (used > 0 && !confirm(`「${actor.name}」は ${used} 個のブロックで使われています。削除すると、それらは未設定に戻ります。`)) return;
                    apply(() => removeActor(diagram, id));
                  }}
                >
                  <Icon name="delete" />
                  削除
                </button>
              </div>
            );
          })}
          </canvas>
        </div>
      )}
      <div className="dialog-foot">
        <button type="button" onClick={() => ref.current?.close()}>
          <Icon name="close" />
          閉じる
        </button>
      </div>
    </dialog>
    {stylingActor && (
      <ActorStyleDialog
        diagram={diagram}
        actor={stylingActor}
        onChange={(next) => {
          onChange(next);
          setError("");
        }}
        onClose={() => setStyling(null)}
      />
    )}
    </>
  );
}
