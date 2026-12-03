import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export interface ClientOptions {
  /** blocess の URL (例: http://127.0.0.1:5184) */
  url: string;
  /** Cloudflare Access の service token の Client ID */
  clientId?: string | undefined;
  /** Cloudflare Access の service token の Client Secret */
  clientSecret?: string | undefined;
  /** test 用の差し替え */
  fetch?: typeof fetch;
}

/** blocess の HTTP API の呼び出し */
export interface Client {
  origin: string;
  viewUrl(id: string): string;
  me(): Promise<{ email: string; canEdit: boolean }>;
  list(): Promise<{ id: string; name: string; version: number; updatedAt: string }[]>;
  create(name: string): Promise<{ diagram: { id: string; name: string; rootIds: string[] }; version: number }>;
  outline(id: string): Promise<{ outline: Record<string, unknown>; version: number }>;
  commands(id: string, commands: unknown[]): Promise<{ version: number; updatedAt: string; results: Record<string, string>[] }>;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
}

export function createClient(options: ClientOptions): Client;

/** blocess の図を読み書きする MCP server を作る。transport につなぐのは呼ぶ側で行う。 */
export function createServer(client: Client, options?: { version?: string }): McpServer;
