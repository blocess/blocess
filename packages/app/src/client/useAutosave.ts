/**
 * 自動保存。最後の変更から少し待って保存し、保存中に変更があれば続けてもう 1 回保存する。
 * 図は書き換えずに作り直されるので、保存済みかどうかは object が同じかどうかで判断する。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Diagram } from "@blocess/core";
import { ApiError, api } from "./api.ts";

export type SaveStatus = "saved" | "dirty" | "saving" | "error" | "conflict";

const SAVE_DELAY_MS = 1000;
const RETRY_DELAY_MS = 5000;

export interface Autosave {
  status: SaveStatus;
  version(): number;
  /** 未保存の変更も、保存中の処理も無いか。true なら、server の内容に置き換えても何も失わない。 */
  clean(): boolean;
  /** 図が変わったことを伝える */
  changed(diagram: Diagram): void;
  /** 待たずに保存し、終わるまで待つ。未保存の変更が残ったら false。 */
  flush(): Promise<boolean>;
  /** server から読み直した内容を、保存済みとして扱う */
  reset(diagram: Diagram, version: number): void;
}

export function useAutosave(initial: Diagram, initialVersion: number, enabled: boolean): Autosave {
  const [status, setStatus] = useState<SaveStatus>("saved");
  const latest = useRef(initial);
  const saved = useRef(initial);
  const version = useRef(initialVersion);
  const running = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopped = useRef(false);

  const save = useCallback(async (): Promise<void> => {
    if (running.current) return running.current;
    const run = (async () => {
      while (latest.current !== saved.current && !stopped.current) {
        const target = latest.current;
        setStatus("saving");
        try {
          const result = await api.save(target, version.current);
          version.current = result.version;
          saved.current = target;
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) {
            stopped.current = true;
            setStatus("conflict");
          } else {
            setStatus("error");
            clearTimeout(timer.current);
            timer.current = setTimeout(() => void save(), RETRY_DELAY_MS);
          }
          return;
        }
      }
      if (!stopped.current) setStatus("saved");
    })();
    running.current = run;
    try {
      await run;
    } finally {
      running.current = null;
    }
  }, []);

  const changed = useCallback(
    (diagram: Diagram) => {
      latest.current = diagram;
      if (!enabled || stopped.current) return;
      setStatus((previous) => (previous === "saving" ? previous : "dirty"));
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(), SAVE_DELAY_MS);
    },
    [enabled, save],
  );

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (enabled) await save();
    return latest.current === saved.current;
  }, [enabled, save]);

  const reset = useCallback((diagram: Diagram, nextVersion: number) => {
    clearTimeout(timer.current);
    latest.current = diagram;
    saved.current = diagram;
    version.current = nextVersion;
    stopped.current = false;
    setStatus("saved");
  }, []);

  // 未保存の変更があるまま閉じようとしたら確認を出す
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (enabled && latest.current !== saved.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      clearTimeout(timer.current);
    };
  }, [enabled]);

  const clean = useCallback(() => latest.current === saved.current && running.current === null && !stopped.current, []);

  return { status, version: useCallback(() => version.current, []), clean, changed, flush, reset };
}
