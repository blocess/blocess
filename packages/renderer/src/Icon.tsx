/**
 * Material Symbols のアイコン。名前を文字として置き、font の合字で絵に変える。
 * font (Material Symbols Outlined) は、この部品を使う側で読み込む。
 */
import type { ReactNode } from "react";

export function Icon(props: { name: string; className?: string }): ReactNode {
  return (
    <span className={`blc-icon${props.className ? ` ${props.className}` : ""}`} aria-hidden="true">
      {props.name}
    </span>
  );
}

/** アイコンの見た目。font が読み込まれる前に名前の文字がはみ出さないよう、1 文字分の大きさで切る。 */
export const iconCss = `
.blc-icon { display: inline-block; flex: none; width: 1em; height: 1em; overflow: hidden; vertical-align: middle;
  font-family: var(--blc-icon-font, "Material Symbols Outlined"); font-size: 16px; font-weight: normal; font-style: normal;
  line-height: 1; letter-spacing: normal; text-transform: none; white-space: nowrap; direction: ltr;
  font-feature-settings: "liga"; -webkit-font-smoothing: antialiased; user-select: none; }
`;
