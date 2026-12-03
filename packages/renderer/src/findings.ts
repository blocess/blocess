/** 入力の抜けとボトルネック候補 (core の Finding) を、画面に出す文にする。 */
import { findOutcome, getBlock, type Diagram, type Finding, type Id } from "@blocess/core";

/** warning: 入力の抜け。hint: 改善を考える手がかり。 */
export type FindingLevel = "warning" | "hint";

const LEVEL: Record<Finding["kind"], FindingLevel> = {
  "dead-end-outcome": "warning",
  "no-trigger": "warning",
  "unset-trigger": "warning",
  "no-actor": "warning",
  "parent-name-missing": "warning",
  "delayed-link": "hint",
  "fan-out": "hint",
  handoffs: "hint",
  issue: "hint",
};

export function findingLevel(finding: Finding): FindingLevel {
  return LEVEL[finding.kind];
}

export function describeFinding(diagram: Diagram, finding: Finding): string {
  const outcomeText = (outcomeId: Id): string => findOutcome(diagram, outcomeId)?.outcome.text || "(未入力の成果)";
  switch (finding.kind) {
    case "dead-end-outcome":
      return `成果「${outcomeText(finding.outcomeId)}」が、どこにもつながっていません`;
    case "no-trigger":
      return "「いつ」が未設定です";
    case "unset-trigger":
      return "「いつ」の参照先の成果がなくなっています";
    case "no-actor":
      return "「誰が」が未設定です";
    case "parent-name-missing":
      return "業務の名前が未入力です";
    case "delayed-link": {
      const trigger = getBlock(diagram, finding.blockId).triggers.find((t) => t.id === finding.triggerId);
      return `時間差や条件のある待ち: ${trigger?.kind === "outcome" ? trigger.condition : ""}`;
    }
    case "fan-out":
      return `成果「${outcomeText(finding.outcomeId)}」を ${finding.count} 個のブロックが待っています`;
    case "handoffs":
      return `登場人物をまたぐ受け渡しが ${finding.count} 回あります`;
    case "issue":
      return `課題: ${getBlock(diagram, finding.blockId).issue.trim()}`;
  }
}

/** ブロックごとの文の一覧にまとめる。 */
export function findingsByBlock(diagram: Diagram, findings: readonly Finding[]): Map<Id, { level: FindingLevel; text: string }[]> {
  const result = new Map<Id, { level: FindingLevel; text: string }[]>();
  for (const finding of findings) {
    const list = result.get(finding.blockId) ?? [];
    list.push({ level: findingLevel(finding), text: describeFinding(diagram, finding) });
    result.set(finding.blockId, list);
  }
  return result;
}
