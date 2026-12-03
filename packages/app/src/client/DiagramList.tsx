/** 図の一覧。作成、読み込み、複製、削除を行う。 */
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Icon } from "@blocess/renderer";
import { api, type DiagramSummary, type Me } from "./api.ts";

const formatDate = (iso: string) => new Date(iso).toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" });

export function DiagramList({ me }: { me: Me }) {
  const [items, setItems] = useState<DiagramSummary[] | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const reload = useCallback(() => api.list().then(setItems, (e: Error) => setError(e.message)), []);
  useEffect(() => void reload(), [reload]);

  const run = async (action: () => Promise<unknown>) => {
    setError("");
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const open = (id: string) => {
    location.hash = `#/d/${encodeURIComponent(id)}`;
  };
  const onImport = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    void run(async () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        throw new Error("JSON として読み込めません");
      }
      open((await api.importDiagram(parsed)).diagram.id);
    });
  };

  return (
    <main className="list">
      <header className="list-head">
        <h1>blocess</h1>
        <span className="list-user">
          {me.email}
          {me.canEdit ? "" : "(閲覧のみ)"}
        </span>
      </header>
      {error && <p className="banner is-error">{error}</p>}
      {me.canEdit && (
        <form
          className="list-create"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => open((await api.create(name.trim())).diagram.id));
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="図の名前 (事業の名前など)" aria-label="図の名前" />
          <button type="submit" className="is-primary">
            <Icon name="add" />
            新しい図を作る
          </button>
          <button type="button" onClick={() => fileRef.current?.click()}>
            <Icon name="upload_file" />
            JSON を読み込む
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onImport} />
        </form>
      )}
      {items === null ? (
        <p className="app-message">読み込み中…</p>
      ) : items.length === 0 ? (
        <p className="app-message">図はまだありません。</p>
      ) : (
        <ul className="list-items">
          {items.map((item) => (
            <li key={item.id}>
              <a href={`#/d/${encodeURIComponent(item.id)}`}>{item.name || "(名前なし)"}</a>
              <span className="list-date">{formatDate(item.updatedAt)} 更新</span>
              {me.canEdit && (
                <>
                  <button type="button" onClick={() => void run(async () => { await api.duplicate(item.id); await reload(); })}>
                    <Icon name="content_copy" />
                    複製
                  </button>
                  <button
                    type="button"
                    className="is-danger"
                    onClick={() => {
                      if (!confirm(`「${item.name || "(名前なし)"}」を削除します。控えも消え、元に戻せません。`)) return;
                      void run(async () => { await api.remove(item.id); await reload(); });
                    }}
                  >
                    <Icon name="delete" />
                    削除
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
