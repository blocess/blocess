/**
 * blocess の画面を build するための Vite の plugin。この package を使う project の vite.config から読み込む。
 *
 * - アイコンを選ぶ一覧の元データ (virtual:icon-catalog) を、build のときに作る。
 *   Material Symbols の名前は font の package の型定義から、emoji は emojibase-data (日本語) から取り出し、
 *   画面が必要とする項目だけにする。
 * - blocess の package は TypeScript の source のまま配るので、Vite がそのまま変換するように設定する。
 *
 * vite.config は Node.js が直接読み込む。node_modules の中の TypeScript は読み込めないので、この file は JavaScript で書く。
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ID = "virtual:icon-catalog";
const RESOLVED = `\0${ID}`;
/** emojibase の group 番号のうち、単独では使わない部品 (肌の色など) */
const COMPONENT_GROUP = 2;

/** 一覧に出す emoji の上限の version。これより新しいものは、OS の font にまだ無く、表示できないことが多い。 */
const EMOJI_MAX_VERSION = 16;

/** source のまま配っている package。事前の bundle の対象から外し、Vite に直接変換させる。 */
const SOURCE_PACKAGES = ["@blocess/app", "@blocess/renderer", "@blocess/layout", "@blocess/core"];

/**
 * @typedef {{ emoji: string, label: string, version: number, group?: number, tags?: string[] }} EmojiEntry
 */

function build() {
  const symbols = [...readFileSync(require.resolve("@material-symbols/font-400/index.d.ts"), "utf8").matchAll(/"([a-z0-9_]+)"/g)].map(
    (match) => /** @type {string} */ (match[1]),
  );
  // 数字で始まる名前 (10k、12mp など) は後ろに回し、最初に見える範囲を使いそうなものにする
  const digit = (/** @type {string} */ name) => (/^\d/.test(name) ? 1 : 0);
  symbols.sort((a, b) => digit(a) - digit(b));
  /** @type {EmojiEntry[]} */
  const entries = require("emojibase-data/ja/data.json");
  /** @type {{ groups: { message: string, order: number }[] }} */
  const messages = require("emojibase-data/ja/messages.json");
  const emojiGroups = messages.groups
    .filter((group) => group.order !== COMPONENT_GROUP)
    .map((group) => ({
      name: group.message,
      // [emoji, 名前, 検索用の語]
      items: entries
        .filter((entry) => entry.group === group.order && entry.version <= EMOJI_MAX_VERSION)
        .map((entry) => [entry.emoji, entry.label, [entry.label, ...(entry.tags ?? [])].join(" ").toLowerCase()]),
    }));
  return `export const symbols = ${JSON.stringify(symbols)};\nexport const emojiGroups = ${JSON.stringify(emojiGroups)};\n`;
}

/** @returns {import("vite").Plugin} */
export function blocess() {
  return {
    name: "blocess",
    config: () => ({
      optimizeDeps: {
        exclude: SOURCE_PACKAGES,
        // 外した package が使う CommonJS の package は、事前の bundle に入れる
        include: ["react", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime"],
      },
      oxc: { jsx: { runtime: "automatic" } },
    }),
    resolveId: (id) => (id === ID ? RESOLVED : null),
    load: (id) => (id === RESOLVED ? build() : null),
  };
}
