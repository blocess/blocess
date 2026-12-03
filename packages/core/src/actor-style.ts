/**
 * 登場人物のアイコンと色の検査。操作 (operations) と読み込み (serialize) の両方が、同じ検査を使う。
 */
import type { ActorIcon } from "./types.ts";

/** 画像の data URL の長さの上限。図 1 つを JSON 1 件で保存するので、大きな画像は受け付けない。 */
export const ACTOR_IMAGE_MAX_LENGTH = 100_000;

/**
 * 画像は data URL だけを受け付ける。外部の URL を許すと、図を開いた人の browser がその server に接続してしまう。
 * SVG は script を含められるので、受け付けない。
 */
export function isValidActorIcon(icon: ActorIcon): boolean {
  if (typeof icon !== "object" || icon === null) return false;
  switch (icon.type) {
    case "emoji":
      return typeof icon.value === "string" && icon.value.trim() !== "" && icon.value.length <= 16;
    case "symbol":
      return typeof icon.name === "string" && /^[a-z0-9_]{1,64}$/.test(icon.name);
    case "image":
      return (
        typeof icon.url === "string" &&
        icon.url.length <= ACTOR_IMAGE_MAX_LENGTH &&
        /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]*={0,2}$/.test(icon.url)
      );
    default:
      return false;
  }
}
