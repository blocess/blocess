#!/usr/bin/env node
/**
 * blocess の MCP server を stdio で起動する。
 *
 *   BLOCESS_URL=http://127.0.0.1:5184 npx @blocess/mcp
 *
 * stdout は MCP の通信に使うので、人に向けた出力はすべて stderr に書く。
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createClient, createServer } from "./src/server.js";

const USAGE = `使い方: blocess-mcp [--url <blocess の URL>]

環境変数:
  BLOCESS_URL                   blocess の URL (--url の代わり)
  BLOCESS_ACCESS_CLIENT_ID      Cloudflare Access の service token の Client ID (deploy 先につなぐとき)
  BLOCESS_ACCESS_CLIENT_SECRET  Cloudflare Access の service token の Client Secret
`;

function fail(/** @type {string} */ message) {
  process.stderr.write(`${message}\n\n${USAGE}`);
  process.exit(1);
}

let args;
try {
  args = parseArgs({ options: { url: { type: "string" }, help: { type: "boolean", short: "h" } } }).values;
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
if (args?.help) {
  process.stderr.write(USAGE);
  process.exit(0);
}

const url = args?.url ?? process.env.BLOCESS_URL;
if (!url) fail("blocess の URL を、--url か BLOCESS_URL で指定してください");

let client;
try {
  client = createClient({
    url: /** @type {string} */ (url),
    clientId: process.env.BLOCESS_ACCESS_CLIENT_ID,
    clientSecret: process.env.BLOCESS_ACCESS_CLIENT_SECRET,
  });
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const server = createServer(/** @type {import("./src/client.js").Client} */ (client), { version });
await server.connect(new StdioServerTransport());
process.stderr.write(`blocess-mcp ${version}: ${client?.origin} に接続する設定で起動しました\n`);
