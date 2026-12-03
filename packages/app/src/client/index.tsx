/** blocess の画面 (図の一覧と編集)。この package を使う project は、mount を呼ぶだけでよい。 */
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, type Me } from "./api.ts";
import { DiagramList } from "./DiagramList.tsx";
import { Editor } from "./Editor.tsx";
import "@fontsource-variable/noto-sans-jp";
import "@material-symbols/font-400/outlined.css";
import "./styles.css";

function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const onChange = () => setHash(location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return hash;
}

function App() {
  const hash = useHash();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.me().then(setMe, (e: Error) => setError(e.message));
  }, []);
  if (error) return <p className="app-message">{error}</p>;
  if (!me) return <p className="app-message">読み込み中…</p>;
  const id = /^#\/d\/([^/]+)$/.exec(hash)?.[1];
  return id ? <Editor key={id} id={decodeURIComponent(id)} me={me} /> : <DiagramList me={me} />;
}

/** blocess の画面を、渡された要素の中に表示する。 */
export function mount(element: HTMLElement): void {
  createRoot(element).render(<App />);
}
