/** 入力の抜けとボトルネック候補の一覧。項目を押すと、そのブロックを画面の中央に出す。 */
import { getBlock, type Diagram, type Finding, type Id } from "@blocess/core";
import { Icon, describeFinding, findingLevel } from "@blocess/renderer";

interface Props {
  diagram: Diagram;
  findings: readonly Finding[];
  onJump(blockId: Id): void;
  onClose(): void;
}

function blockLabel(diagram: Diagram, blockId: Id): string {
  const block = getBlock(diagram, blockId);
  return block.name.trim() || block.what.trim().slice(0, 24) || "(名前なし)";
}

export function FindingPanel({ diagram, findings, onJump, onClose }: Props) {
  const groups = [
    { title: "入力の抜け", items: findings.filter((f) => findingLevel(f) === "warning") },
    { title: "ボトルネックの候補", items: findings.filter((f) => findingLevel(f) === "hint") },
  ];
  return (
    <aside className="findings" aria-label="確認したい点">
      <header>
        <h2>確認したい点</h2>
        <button type="button" onClick={onClose}>
          <Icon name="close" />
          閉じる
        </button>
      </header>
      {findings.length === 0 && <p className="app-message">いまのところありません。</p>}
      {groups.map(
        (group) =>
          group.items.length > 0 && (
            <section key={group.title}>
              <h3>
                {group.title} ({group.items.length})
              </h3>
              <ul>
                {group.items.map((finding, index) => (
                  <li key={index}>
                    <button type="button" onClick={() => onJump(finding.blockId)}>
                      <strong>{blockLabel(diagram, finding.blockId)}</strong>
                      <span>{describeFinding(diagram, finding)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
    </aside>
  );
}
