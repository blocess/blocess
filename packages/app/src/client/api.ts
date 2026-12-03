/** 保存用 API の呼び出し。 */
import type { Diagram } from "@blocess/core";

export interface Me {
  email: string;
  canEdit: boolean;
}
export interface DiagramSummary {
  id: string;
  name: string;
  version: number;
  updatedAt: string;
}
export interface LoadedDiagram {
  diagram: Diagram;
  version: number;
  updatedAt: string;
}
export interface SnapshotSummary {
  id: string;
  kind: "auto" | "named";
  name: string;
  createdAt: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const data = (await response.json().catch(() => null)) as { error?: string; message?: string } | null;
  if (!response.ok) {
    throw new ApiError(response.status, data?.error ?? "unknown", data?.message ?? `失敗しました (${response.status})`);
  }
  return data as T;
}

const path = (id: string) => `/api/diagrams/${encodeURIComponent(id)}`;

export const api = {
  me: () => call<Me>("GET", "/api/me"),
  list: () => call<DiagramSummary[]>("GET", "/api/diagrams"),
  create: (name: string) => call<LoadedDiagram>("POST", "/api/diagrams", { name }),
  importDiagram: (diagram: unknown) => call<LoadedDiagram>("POST", "/api/diagrams", { diagram }),
  load: (id: string) => call<LoadedDiagram>("GET", path(id)),
  version: (id: string) => call<{ version: number }>("GET", `${path(id)}/version`),
  save: (diagram: Diagram, baseVersion: number) =>
    call<{ version: number; updatedAt: string }>("PUT", path(diagram.id), { diagram, baseVersion }),
  remove: (id: string) => call<{ ok: true }>("DELETE", path(id)),
  duplicate: (id: string) => call<LoadedDiagram>("POST", `${path(id)}/duplicate`),
  snapshots: (id: string) => call<SnapshotSummary[]>("GET", `${path(id)}/snapshots`),
  createSnapshot: (id: string, name: string) => call<{ ok: true }>("POST", `${path(id)}/snapshots`, { name }),
  restore: (id: string, snapshotId: string, baseVersion: number) =>
    call<LoadedDiagram>("POST", `${path(id)}/snapshots/${encodeURIComponent(snapshotId)}/restore`, { baseVersion }),
};
