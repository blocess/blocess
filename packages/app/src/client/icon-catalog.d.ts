/** vite-plugin.js (Vite の plugin) が build のときに作る、アイコンを選ぶ一覧の元データ。 */
declare module "virtual:icon-catalog" {
  /** Material Symbols のアイコン名 */
  export const symbols: string[];
  /** emoji。items は [emoji, 名前, 検索用の語] */
  export const emojiGroups: { name: string; items: [string, string, string][] }[];
}
