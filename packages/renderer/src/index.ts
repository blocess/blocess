import "./html-in-canvas.d.ts";

export { DiagramCanvas, supportsHtmlInCanvas, type DiagramCanvasHandle, type DiagramCanvasProps } from "./DiagramCanvas.tsx";
export { applyIntent, type Intent, type IntentResult } from "./intent.ts";
export type { View } from "./paint.ts";
export { describeFinding, findingLevel, findingsByBlock, type FindingLevel } from "./findings.ts";
export { Icon, iconCss } from "./Icon.tsx";
export { ActorAvatar, actorColorOf, actorCss, identiconCells } from "./actor.tsx";
