/**
 * 開発用の画面。server と保存を通さずに、見本データを直接描く。
 * URL: ?fixture=名前 &expanded=all|none &readonly=1 &view=x,y,scale &findings=1 &mode=lanes
 */
import { useCallback, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { CoreError, createSequentialIdGenerator, findFindings, isLeaf, type Diagram, type Id } from "@blocess/core";
import { DiagramCanvas, applyIntent, type Intent, type View } from "../src/index.ts";
import { fixtures } from "./fixtures.ts";
// 見た目の比較が環境の font に左右されないよう、同梱の font で描く
import "@fontsource-variable/noto-sans-jp";
import "@material-symbols/font-400/outlined.css";

const params = new URLSearchParams(location.search);
const initial = (fixtures[params.get("fixture") ?? "invoice"] ?? fixtures.invoice)!();
const initialExpanded = new Set<Id>(
  params.get("expanded") === "all" ? Object.values(initial.blocks).filter((b) => !isLeaf(b)).map((b) => b.id) : [],
);
const viewParam = params.get("view")?.split(",").map(Number);
const initialView: View | undefined =
  viewParam?.length === 3 ? { x: viewParam[0]!, y: viewParam[1]!, scale: viewParam[2]! } : undefined;
const ids = createSequentialIdGenerator("n");

function App() {
  const [diagram, setDiagram] = useState<Diagram>(initial);
  const [expanded, setExpanded] = useState<ReadonlySet<Id>>(initialExpanded);
  const toggle = useCallback((id: Id) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);
  const onIntent = useCallback((intent: Intent) => {
    setDiagram((previous) => {
      try {
        const result = applyIntent(previous, ids, intent);
        if (result.expand !== undefined) {
          const id = result.expand;
          setExpanded((e) => new Set(e).add(id));
        }
        return result.diagram;
      } catch (error) {
        if (!(error instanceof CoreError)) throw error;
        console.warn(error.code, error.message);
        return previous;
      }
    });
  }, []);
  const readOnly = useMemo(() => params.get("readonly") === "1", []);
  const findings = useMemo(() => (params.get("findings") === "1" ? findFindings(diagram) : []), [diagram]);
  return (
    <DiagramCanvas
      diagram={diagram}
      expanded={expanded}
      onToggleExpand={toggle}
      onIntent={onIntent}
      readOnly={readOnly}
      findings={findings}
      mode={params.get("mode") === "lanes" ? "lanes" : "nested"}
      {...(initialView ? { initialView } : {})}
    />
  );
}

createRoot(document.getElementById("root")!).render(<App />);
