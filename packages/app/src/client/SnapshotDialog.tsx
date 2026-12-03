/** 控えの一覧。名前を付けて残す、控えの内容に戻す。 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@blocess/renderer";
import { api, type LoadedDiagram, type SnapshotSummary } from "./api.ts";

const formatDate = (iso: string) => new Date(iso).toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" });

interface Props {
  diagramId: string;
  /** 未保存の変更を保存する。保存しきれなければ false。 */
  flush(): Promise<boolean>;
  version(): number;
  onRestored(loaded: LoadedDiagram): void;
  onClose(): void;
}

export function SnapshotDialog({ diagramId, flush, version, onRestored, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<SnapshotSummary[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(
    () => api.snapshots(diagramId).then(setItems, (e: Error) => setError(e.message)),
    [diagramId],
  );
  useEffect(() => {
    ref.current?.showModal();
    void reload();
  }, [reload]);

  const run = async (action: () => Promise<void>) => {
    setError("");
    setBusy(true);
    try {
      if (!(await flush())) throw new Error("未保存の変更を保存できませんでした。保存の状態を確認してください。");
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={ref} className="dialog" onClose={onClose}>
      <h2>控え</h2>
      <form
        className="dialog-create"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await api.createSnapshot(diagramId, name);
            setName("");
            await reload();
          });
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="控えの名前 (例: 見直し前)" aria-label="控えの名前" />
        <button type="submit" className="is-primary" disabled={busy || name.trim() === ""}>
          <Icon name="bookmark_add" />
          いまの内容を残す
        </button>
      </form>
      {error && <p className="banner is-error">{error}</p>}
      {items === null ? (
        <p className="app-message">読み込み中…</p>
      ) : items.length === 0 ? (
        <p className="app-message">控えはまだありません。保存のたびに、10 分に 1 回まで自動で残ります。</p>
      ) : (
        <ul className="dialog-items">
          {items.map((item) => (
            <li key={item.id}>
              <span className="dialog-name">{item.kind === "named" ? item.name : "自動"}</span>
              <span className="list-date">{formatDate(item.createdAt)}</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (!confirm("この控えの内容に戻します。いまの内容は自動の控えに残ります。")) return;
                  void run(async () => {
                    onRestored(await api.restore(diagramId, item.id, version()));
                    ref.current?.close();
                  });
                }}
              >
                <Icon name="undo" />
                この内容に戻す
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="dialog-foot">
        <button type="button" onClick={() => ref.current?.close()}>
          <Icon name="close" />
          閉じる
        </button>
      </div>
    </dialog>
  );
}
