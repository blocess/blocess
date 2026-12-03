import type { IdGenerator } from "./types.ts";

/** 連番の ID。test と見本データ用。 */
export function createSequentialIdGenerator(prefix = "id", start = 1): IdGenerator {
  let next = start;
  return () => `${prefix}${next++}`;
}

// DOM の型に依存しないよう、使う分だけ宣言する (browser / Workers / Node.js に共通で存在する)。
declare const crypto: { randomUUID(): string };

/** 本番用の ID。 */
export function createRandomIdGenerator(): IdGenerator {
  return () => crypto.randomUUID();
}
