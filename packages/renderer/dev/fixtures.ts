/** 見本データ。開発用の画面と visual regression testing の両方で使う。 */
import {
  addActor,
  addNextBlock,
  addOutcome,
  addTrigger,
  connect,
  createDiagram,
  createSequentialIdGenerator,
  group,
  updateBlock,
  updateTrigger,
  type Diagram,
  type Id,
} from "@blocess/core";

function empty(): Diagram {
  return createDiagram(createSequentialIdGenerator(), "空の図");
}

/** 例の「請求書発行業務」に、差し戻しと時間差のあるつながりを足したもの。 */
function invoice(): Diagram {
  const ids = createSequentialIdGenerator();
  let d = createDiagram(ids, "請求書発行");
  const draft = d.rootIds[0] as Id;
  const actor = (name: string, kind: "internal" | "external" | "system"): Id => {
    const r = addActor(d, ids, { name, kind });
    d = r.diagram;
    return r.actorId;
  };
  const team = actor("経理チーム", "internal");
  const staff = actor("営業担当者", "internal");
  const client = actor("取引先", "external");
  const clerk = actor("事務担当者", "internal");

  d = updateBlock(d, draft, {
    name: "雛形の準備",
    actorId: team,
    what: "会計システムから最新の雛形をダウンロードして共通の内容を記載する",
    duration: { value: 30, unit: "minute" },
  });
  d = addTrigger(d, ids, draft, { kind: "schedule", text: "数ヶ月に一度" }).diagram;
  const shared = addOutcome(d, ids, draft, { text: "記載済みの雛形を営業担当者に共有する" });
  const submit = addNextBlock(shared.diagram, ids, { outcomeId: shared.outcomeId });
  d = updateBlock(submit.diagram, submit.blockId, {
    name: "入力と提出",
    actorId: staff,
    what: "契約の内容や前回の請求書を見ながら日付・金額・宛先・振込先などを入力して提出する",
    duration: { value: 2, unit: "hour" },
    waitTime: { value: 3, unit: "day" },
  });
  const submitted = addOutcome(d, ids, submit.blockId, { text: "メールで取引先に請求書を送る", recipientActorId: client });
  const rejected = addOutcome(submitted.diagram, ids, submit.blockId, { text: "不備で差し戻された" });
  d = connect(rejected.diagram, ids, rejected.outcomeId, draft).diagram;
  const grouped = group(d, ids, [draft, submit.blockId], "請求書発行業務");

  const account = addNextBlock(grouped.diagram, ids, { outcomeId: submitted.outcomeId }, { after: grouped.parentId });
  d = updateBlock(account.diagram, account.blockId, { name: "顧客アカウントを発行する", actorId: clerk, what: "会計システム でアカウントを発行する" });
  const listed = addOutcome(d, ids, account.blockId, { text: "削除予定リストに追加する" });
  const remove = addNextBlock(listed.diagram, ids, { outcomeId: listed.outcomeId });
  d = updateBlock(remove.diagram, remove.blockId, { name: "アカウントを削除する", actorId: clerk, what: "削除予定リストのアカウントを削除する" });
  const trigger = d.blocks[remove.blockId]?.triggers[0]?.id as Id;
  return updateTrigger(d, remove.blockId, trigger, { condition: "追加から6ヶ月後" });
}

/** count 個のブロックを 1 本につないだ図。perGroup を渡すと、その数ごとに親でまとめる。 */
function chain(count: number, perGroup = 0): Diagram {
  const ids = createSequentialIdGenerator();
  let d = createDiagram(ids, `${count} 個の鎖`);
  const blocks = [d.rootIds[0] as Id];
  for (let i = 1; i < count; i++) {
    const r = addNextBlock(d, ids, { blockId: blocks.at(-1) as Id });
    d = r.diagram;
    blocks.push(r.blockId);
  }
  blocks.forEach((id, i) => {
    d = updateBlock(d, id, { name: `手順 ${i + 1}`, what: i % 3 === 0 ? "内容を確認して次の担当者に渡す" : "処理する" });
  });
  for (let start = 0; perGroup > 0 && start < count; start += perGroup) {
    d = group(d, ids, blocks.slice(start, start + perGroup), `業務 ${start / perGroup + 1}`).diagram;
  }
  return d;
}

/** 2 つのブロックの成果を、1 つのブロックが待つ図。 */
function join(): Diagram {
  const ids = createSequentialIdGenerator();
  let d = createDiagram(ids, "合流");
  const a = d.rootIds[0] as Id;
  d = updateBlock(d, a, { name: "見積もりを作る" });
  const quote = addOutcome(d, ids, a, { text: "見積書" });
  const c = addNextBlock(quote.diagram, ids, { outcomeId: quote.outcomeId });
  d = updateBlock(c.diagram, c.blockId, { name: "契約する" });
  const b = addNextBlock(d, ids, { blockId: a });
  d = updateBlock(b.diagram, b.blockId, { name: "与信を確認する" });
  d = { ...d, rootIds: [a, b.blockId, c.blockId] };
  const credit = addOutcome(d, ids, b.blockId, { text: "与信の結果" });
  return connect(credit.diagram, ids, credit.outcomeId, c.blockId).diagram;
}

export const fixtures: Record<string, () => Diagram> = {
  empty,
  invoice,
  join,
  chain16: () => chain(16),
  nested: () => chain(24, 4),
  big300: () => chain(300, 10),
};
