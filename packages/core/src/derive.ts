/** 図から導出する情報。親ブロックの自動要約と、ボトルネック候補。 */
import { allBlockIds, getBlock, isLeaf, leafIds, listLinks } from "./query.ts";
import type { Diagram, Duration, Id, Outcome, TimeUnit, Trigger } from "./types.ts";

export type TimeBasis = "working" | "calendar";

/**
 * 分への換算表。
 * - working (所要時間): 作業の量。1日 = 8時間、1週 = 5日、1ヶ月 = 20日。
 * - calendar (待ち時間): 経過する時間。1日 = 24時間、1週 = 7日、1ヶ月 = 30日。
 */
const MINUTES: Record<TimeBasis, Record<TimeUnit, number>> = {
  working: { minute: 1, hour: 60, day: 60 * 8, week: 60 * 8 * 5, month: 60 * 8 * 20 },
  calendar: { minute: 1, hour: 60, day: 60 * 24, week: 60 * 24 * 7, month: 60 * 24 * 30 },
};

export function toMinutes(duration: Duration, basis: TimeBasis): number {
  return duration.value * MINUTES[basis][duration.unit];
}

export interface BlockSummary {
  /** 関わる登場人物 (登場順) */
  actorIds: Id[];
  /** 外から入る「いつ」: 定期・外部・未設定、または枠の外の成果を参照するもの */
  incoming: { blockId: Id; trigger: Trigger }[];
  /** 外へ出る成果: 枠の中だけで使われているもの以外 */
  outgoing: { blockId: Id; outcome: Outcome }[];
  /** 合計。1 件も入力がなければ null。所要時間は稼働時間、待ち時間は暦で換算する。 */
  totals: {
    durationMinutes: number | null;
    waitMinutes: number | null;
    cost: number | null;
  };
}

/** ブロックの要約。親なら子孫の末端から導出し、末端なら自分自身の内容になる。 */
export function summarizeBlock(diagram: Diagram, blockId: Id): BlockSummary {
  const leaves = leafIds(diagram, blockId);
  const inside = new Set(leaves);
  const consumers = new Map<Id, Id[]>();
  for (const link of listLinks(diagram)) {
    consumers.set(link.outcomeId, [...(consumers.get(link.outcomeId) ?? []), link.toBlockId]);
  }
  const insideOutcomes = new Set(
    leaves.flatMap((id) => getBlock(diagram, id).outcomes.map((o) => o.id)),
  );

  const summary: BlockSummary = {
    actorIds: [],
    incoming: [],
    outgoing: [],
    totals: { durationMinutes: null, waitMinutes: null, cost: null },
  };
  const add = (current: number | null, value: number | null): number | null =>
    value === null ? current : (current ?? 0) + value;

  for (const id of leaves) {
    const block = getBlock(diagram, id);
    if (block.actorId !== null && !summary.actorIds.includes(block.actorId)) {
      summary.actorIds.push(block.actorId);
    }
    for (const trigger of block.triggers) {
      const internal =
        trigger.kind === "outcome" &&
        trigger.outcomeIds.length > 0 &&
        trigger.outcomeIds.every((o) => insideOutcomes.has(o));
      if (!internal) summary.incoming.push({ blockId: id, trigger });
    }
    for (const outcome of block.outcomes) {
      const used = consumers.get(outcome.id) ?? [];
      if (used.length === 0 || used.some((c) => !inside.has(c))) {
        summary.outgoing.push({ blockId: id, outcome });
      }
    }
    const { totals } = summary;
    totals.durationMinutes = add(totals.durationMinutes, block.duration && toMinutes(block.duration, "working"));
    totals.waitMinutes = add(totals.waitMinutes, block.waitTime && toMinutes(block.waitTime, "calendar"));
    totals.cost = add(totals.cost, block.cost);
  }
  return summary;
}

export type Finding =
  /** どこからも参照されず、渡し先もない成果 (行き止まり) */
  | { kind: "dead-end-outcome"; blockId: Id; outcomeId: Id }
  /** 「いつ」が 1 件もない末端ブロック */
  | { kind: "no-trigger"; blockId: Id }
  /** 参照先の成果が消えた「いつ」 */
  | { kind: "unset-trigger"; blockId: Id; triggerId: Id }
  /** 担当者が未設定の末端ブロック */
  | { kind: "no-actor"; blockId: Id }
  /** 名前が未入力の親ブロック */
  | { kind: "parent-name-missing"; blockId: Id }
  /** 条件 (時間差など) が付いたつながり */
  | { kind: "delayed-link"; blockId: Id; triggerId: Id }
  /** 多くのブロックが待っている成果 */
  | { kind: "fan-out"; blockId: Id; outcomeId: Id; count: number }
  /** 登場人物をまたぐ受け渡しが多い親ブロック */
  | { kind: "handoffs"; blockId: Id; count: number }
  /** 課題メモがあるブロック */
  | { kind: "issue"; blockId: Id };

export interface FindingOptions {
  /** この数以上のブロックが待つ成果を fan-out とする (既定 3) */
  fanOutThreshold?: number;
  /** 枠の中の受け渡しがこの数以上の親を handoffs とする (既定 3) */
  handoffThreshold?: number;
}

/** 入力の抜けと、ボトルネックの候補を表示順で返す。 */
export function findFindings(diagram: Diagram, options: FindingOptions = {}): Finding[] {
  const fanOutThreshold = options.fanOutThreshold ?? 3;
  const handoffThreshold = options.handoffThreshold ?? 3;
  const links = listLinks(diagram);
  const consumerCount = new Map<Id, Set<Id>>();
  for (const link of links) {
    const set = consumerCount.get(link.outcomeId) ?? new Set<Id>();
    set.add(link.toBlockId);
    consumerCount.set(link.outcomeId, set);
  }

  const findings: Finding[] = [];
  for (const blockId of allBlockIds(diagram)) {
    const block = getBlock(diagram, blockId);
    if (!isLeaf(block)) {
      if (block.name.trim() === "") findings.push({ kind: "parent-name-missing", blockId });
      const inside = new Set(leafIds(diagram, blockId));
      const count = links.filter((link) => {
        if (!inside.has(link.fromBlockId) || !inside.has(link.toBlockId)) return false;
        const from = getBlock(diagram, link.fromBlockId).actorId;
        const to = getBlock(diagram, link.toBlockId).actorId;
        return from !== null && to !== null && from !== to;
      }).length;
      if (count >= handoffThreshold) findings.push({ kind: "handoffs", blockId, count });
      continue;
    }
    if (block.triggers.length === 0) findings.push({ kind: "no-trigger", blockId });
    if (block.actorId === null) findings.push({ kind: "no-actor", blockId });
    for (const trigger of block.triggers) {
      if (trigger.kind !== "outcome") continue;
      if (trigger.outcomeIds.length === 0) {
        findings.push({ kind: "unset-trigger", blockId, triggerId: trigger.id });
      } else if (trigger.condition !== "") {
        findings.push({ kind: "delayed-link", blockId, triggerId: trigger.id });
      }
    }
    for (const outcome of block.outcomes) {
      const count = consumerCount.get(outcome.id)?.size ?? 0;
      if (count === 0 && outcome.recipientActorId === null) {
        findings.push({ kind: "dead-end-outcome", blockId, outcomeId: outcome.id });
      }
      if (count >= fanOutThreshold) {
        findings.push({ kind: "fan-out", blockId, outcomeId: outcome.id, count });
      }
    }
    if (block.issue.trim() !== "") findings.push({ kind: "issue", blockId });
  }
  return findings;
}
