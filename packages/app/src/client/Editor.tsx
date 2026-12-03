/** 図 1 つの編集画面。上の帯に名前・保存の状態・控え・書き出し、残り全体に図を置く。 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CoreError,
  ancestorIds,
  createRandomIdGenerator,
  findFindings,
  isLeaf,
  renameDiagram,
  serializeDiagram,
  type Diagram,
  type Id,
} from "@blocess/core";
import { DiagramCanvas, Icon, applyIntent, type DiagramCanvasHandle, type Intent } from "@blocess/renderer";
import { ActorDialog } from "./ActorDialog.tsx";
import { api, type LoadedDiagram, type Me } from "./api.ts";
import { FindingPanel } from "./FindingPanel.tsx";
import { SnapshotDialog } from "./SnapshotDialog.tsx";
import { useAutosave, type SaveStatus } from "./useAutosave.ts";

const ids = createRandomIdGenerator();

/** ほかからの更新を確かめる間隔 */
const REMOTE_CHECK_INTERVAL_MS = 2000;

const STATUS_TEXT: Record<SaveStatus, string> = {
  saved: "保存済み",
  dirty: "未保存の変更があります",
  saving: "保存中…",
  error: "保存に失敗しました。自動でやり直します",
  conflict: "ほかの画面で更新されました",
};

/** 開いている親ブロックは、図ごとにこの browser に覚えておく (図の内容ではないので保存しない)。 */
function loadExpanded(diagramId: string): Set<Id> {
  try {
    const raw = localStorage.getItem(`blocess:expanded:${diagramId}`);
    return new Set(raw ? (JSON.parse(raw) as Id[]) : []);
  } catch {
    return new Set();
  }
}
function storeExpanded(diagramId: string, expanded: ReadonlySet<Id>): void {
  try {
    localStorage.setItem(`blocess:expanded:${diagramId}`, JSON.stringify([...expanded]));
  } catch {
    // 保存できなくても、開閉そのものは動く
  }
}

type Mode = "nested" | "lanes";
function loadMode(): Mode {
  try {
    return localStorage.getItem("blocess:mode") === "lanes" ? "lanes" : "nested";
  } catch {
    return "nested";
  }
}

export function Editor({ id, me }: { id: string; me: Me }) {
  const [loaded, setLoaded] = useState<LoadedDiagram | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.load(id).then(setLoaded, (e: Error) => setError(e.message));
  }, [id]);
  if (error) {
    return (
      <p className="app-message">
        {error} <a href="#/">一覧に戻る</a>
      </p>
    );
  }
  if (!loaded) return <p className="app-message">読み込み中…</p>;
  return <LoadedEditor initial={loaded} me={me} />;
}

function LoadedEditor({ initial, me }: { initial: LoadedDiagram; me: Me }) {
  const id = initial.diagram.id;
  const [diagram, setDiagram] = useState<Diagram>(initial.diagram);
  const current = useRef(initial.diagram);
  const [expanded, setExpanded] = useState<ReadonlySet<Id>>(() => loadExpanded(id));
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState<Mode>(loadMode);
  const changeMode = (next: Mode) => {
    setMode(next);
    try {
      localStorage.setItem("blocess:mode", next);
    } catch {
      // 覚えられなくても、切り替えそのものは動く
    }
  };
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [actorsOpen, setActorsOpen] = useState(false);
  const [findingsOpen, setFindingsOpen] = useState(false);
  const [focus, setFocus] = useState<{ blockId: Id; token: number } | undefined>(undefined);
  const findings = useMemo(() => findFindings(diagram), [diagram]);
  const canvas = useRef<DiagramCanvasHandle>(null);
  const [scale, setScale] = useState(1);
  const autosave = useAutosave(initial.diagram, initial.version, me.canEdit);

  useEffect(() => storeExpanded(id, expanded), [id, expanded]);
  useEffect(() => {
    document.title = `${diagram.name || "(名前なし)"} - blocess`;
    return () => {
      document.title = "blocess";
    };
  }, [diagram.name]);

  const replace = useCallback(
    (next: Diagram) => {
      current.current = next;
      setDiagram(next);
      autosave.changed(next);
    },
    [autosave],
  );

  const onIntent = useCallback(
    (intent: Intent) => {
      try {
        const result = applyIntent(current.current, ids, intent);
        if (result.expand !== undefined) {
          const opened = result.expand;
          setExpanded((previous) => new Set(previous).add(opened));
        }
        setMessage("");
        replace(result.diagram);
      } catch (e) {
        if (!(e instanceof CoreError)) throw e;
        setMessage(e.message);
      }
    },
    [replace],
  );

  const toggle = useCallback((blockId: Id) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (!next.delete(blockId)) next.add(blockId);
      return next;
    });
  }, []);

  /** 閉じた親の中にあるブロックも見えるように開いてから、画面の中央に出す。 */
  const jumpTo = useCallback((blockId: Id) => {
    const ancestors = ancestorIds(current.current, blockId);
    setExpanded((previous) => new Set([...previous, ...ancestors]));
    setFocus((previous) => ({ blockId, token: (previous?.token ?? 0) + 1 }));
  }, []);

  /** server の内容に置き換える (読み直し、控えに戻した後)。 */
  const adopt = useCallback(
    (next: LoadedDiagram) => {
      current.current = next.diagram;
      setDiagram(next.diagram);
      autosave.reset(next.diagram, next.version);
      setMessage("");
    },
    [autosave],
  );

  const reload = () => api.load(id).then(adopt, (e: Error) => setMessage(e.message));

  // ほかの画面や AI Agent による更新を取り込む。この画面に未保存の変更があるあいだは取り込まない
  // (その場合は、次の保存が競合になり、これまでどおり読み直すかを選べる)。
  const adoptLatest = useRef(adopt);
  adoptLatest.current = adopt;
  const { clean, version: savedVersion } = autosave;
  useEffect(() => {
    let stopped = false;
    let busy = false;
    const check = async () => {
      if (busy || document.visibilityState !== "visible" || !clean()) return;
      busy = true;
      try {
        const { version } = await api.version(id);
        if (stopped || version <= savedVersion() || !clean()) return;
        const next = await api.load(id);
        // 読んでいるあいだに、この画面で編集が始まっていたら捨てる
        if (!stopped && clean() && next.version > savedVersion()) adoptLatest.current(next);
      } catch {
        // 通信の失敗は、次の回で確かめ直す
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(() => void check(), REMOTE_CHECK_INTERVAL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [id, clean, savedVersion]);

  const exportJson = () => {
    const url = URL.createObjectURL(new Blob([serializeDiagram(current.current)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${current.current.name || "blocess"}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="editor">
      <header className="editor-bar">
        <a href="#/" className="editor-back">
          <Icon name="arrow_back" />
          一覧
        </a>
        <input
          className="editor-name"
          value={diagram.name}
          readOnly={!me.canEdit}
          placeholder="図の名前"
          aria-label="図の名前"
          onChange={(event) => replace(renameDiagram(current.current, event.target.value))}
        />
        <span className={`editor-status is-${autosave.status}`} role="status">
          {me.canEdit ? STATUS_TEXT[autosave.status] : "閲覧のみ"}
        </span>
        <span className="editor-spacer" />
        <span className="editor-modes" role="group" aria-label="表示">
          <button type="button" aria-pressed={mode === "nested"} onClick={() => changeMode("nested")}>
            <Icon name="account_tree" />
            入れ子
          </button>
          <button type="button" aria-pressed={mode === "lanes"} onClick={() => changeMode("lanes")}>
            <Icon name="view_stream" />
            レーン
          </button>
        </span>
        <span className="editor-group" role="group" aria-label="拡大と縮小">
          <button type="button" title="ズームアウト" aria-label="ズームアウト" onClick={() => canvas.current?.zoomOut()}>
            <Icon name="zoom_out" />
          </button>
          <button
            type="button"
            className="editor-scale"
            title="ズームリセット (全体が収まる大きさに戻す)"
            aria-label="ズームリセット"
            onClick={() => canvas.current?.resetZoom()}
          >
            <Icon name="fit_screen" />
            {Math.round(scale * 100)}%
          </button>
          <button type="button" title="ズームイン" aria-label="ズームイン" onClick={() => canvas.current?.zoomIn()}>
            <Icon name="zoom_in" />
          </button>
        </span>
        <span className="editor-group" role="group" aria-label="開閉">
          <button
            type="button"
            onClick={() => setExpanded(new Set(Object.values(current.current.blocks).filter((b) => !isLeaf(b)).map((b) => b.id)))}
          >
            <Icon name="unfold_more" />
            全部開く
          </button>
          <button type="button" onClick={() => setExpanded(new Set())}>
            <Icon name="unfold_less" />
            全部閉じる
          </button>
        </span>
        <button type="button" aria-pressed={findingsOpen} onClick={() => setFindingsOpen(!findingsOpen)}>
          <Icon name="fact_check" />
          確認したい点 {findings.length}
        </button>
        {me.canEdit && (
          <button type="button" onClick={() => setActorsOpen(true)}>
            <Icon name="group" />
            登場人物
          </button>
        )}
        {me.canEdit && (
          <button type="button" onClick={() => setSnapshotsOpen(true)}>
            <Icon name="history" />
            控え
          </button>
        )}
        <button type="button" onClick={exportJson}>
          <Icon name="download" />
          JSON を書き出す
        </button>
      </header>
      {autosave.status === "conflict" && (
        <p className="banner is-error">
          この図はほかの画面で更新されたため、保存を止めています。読み直すと、この画面でまだ保存されていない変更は失われます。
          必要なら先に「JSON を書き出す」で手元に残してください。
          <button type="button" onClick={() => void reload()}>
            <Icon name="refresh" />
            読み直す
          </button>
        </p>
      )}
      {message && (
        <p className="banner">
          {message}
          <button type="button" onClick={() => setMessage("")}>
            <Icon name="close" />
            閉じる
          </button>
        </p>
      )}
      <div className="editor-canvas">
        <DiagramCanvas
          diagram={diagram}
          expanded={expanded}
          onToggleExpand={toggle}
          onIntent={onIntent}
          readOnly={!me.canEdit || autosave.status === "conflict"}
          ref={canvas}
          onScaleChange={setScale}
          findings={findings}
          mode={mode}
          {...(focus ? { focus } : {})}
        />
        {findingsOpen && (
          <FindingPanel diagram={diagram} findings={findings} onJump={jumpTo} onClose={() => setFindingsOpen(false)} />
        )}
      </div>
      {actorsOpen && <ActorDialog diagram={diagram} ids={ids} onChange={replace} onClose={() => setActorsOpen(false)} />}
      {snapshotsOpen && (
        <SnapshotDialog
          diagramId={id}
          flush={autosave.flush}
          version={autosave.version}
          onRestored={adopt}
          onClose={() => setSnapshotsOpen(false)}
        />
      )}
    </div>
  );
}
