/**
 * Material Symbols のアイコン。名前を文字として置き、font の合字で絵に変える。
 * font (Material Symbols Outlined) は、この部品を使う側で読み込む。
 * blc-icon は、外から大きさを変えるための class 名 (例: .toolbar .blc-icon { font-size: 18px })。
 */
import type { ReactNode } from "react";
import styles from "./Icon.module.css";

export function Icon(props: { name: string; className?: string | undefined }): ReactNode {
  return (
    <span className={`${styles.icon} blc-icon${props.className ? ` ${props.className}` : ""}`} aria-hidden="true">
      {props.name}
    </span>
  );
}
