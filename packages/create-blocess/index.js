#!/usr/bin/env node
/**
 * blocess を deploy するための project を作る。
 *   pnpm create blocess <directory> [--from <tarball の directory>]
 *
 * 作る project は、blocess の package (@blocess/app) を読み込むだけの薄いもの。
 * 設定 (Worker の名前、D1 の database、Cloudflare Access) は、作った project の側で持つ。
 */
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const VERSION = JSON.parse(readFileSync(join(HERE, "package.json"), "utf8")).version;
/** 作った project が (直接または間接に) 使う blocess の package */
const PACKAGES = ["@blocess/app", "@blocess/renderer", "@blocess/layout", "@blocess/core"];

const USAGE = `使い方: pnpm create blocess <directory> [--from <directory>]

  <directory>         project を作る場所。名前は Worker と D1 の database の名前にも使う
  --from <directory>  registry の代わりに、この directory にある tarball (pnpm pack で作ったもの) を使う`;

/** Worker の名前に使える形 (小文字の英数字と -) か */
export function isValidName(name) {
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name);
}

/** --from の directory から、各 package の tarball を探す。 */
function findTarballs(directory) {
  const files = readdirSync(directory);
  return Object.fromEntries(
    PACKAGES.map((name) => {
      const prefix = `${name.slice(1).replace("/", "-")}-`;
      const file = files.filter((f) => f.startsWith(prefix) && f.endsWith(".tgz")).sort().at(-1);
      if (!file) throw new Error(`${directory} に ${prefix}*.tgz がありません`);
      return [name, `file:${join(directory, file)}`];
    }),
  );
}

/**
 * project を作る。
 * @param {{ target: string, from?: string }} options target は作る場所、from は tarball の directory
 * @returns {{ name: string, directory: string }}
 */
export function createProject(options) {
  const directory = resolve(options.target);
  const name = basename(directory);
  if (!isValidName(name)) {
    throw new Error(`「${name}」は名前に使えません。小文字の英数字と - だけにしてください (Worker の名前になります)`);
  }
  if (existsSync(directory) && readdirSync(directory).length > 0) {
    throw new Error(`${directory} は空ではありません`);
  }
  const tarballs = options.from === undefined ? null : findTarballs(resolve(options.from));

  cpSync(join(HERE, "template"), directory, { recursive: true });
  // npm は package の中の .gitignore を配らないので、別の名前で持っておく
  renameSync(join(directory, "_gitignore"), join(directory, ".gitignore"));
  for (const file of ["package.json", "wrangler.jsonc", "README.md", "index.html"]) {
    const path = join(directory, file);
    writeFileSync(path, readFileSync(path, "utf8").replaceAll("__NAME__", name).replaceAll("__VERSION__", VERSION));
  }
  if (tarballs) {
    const path = join(directory, "package.json");
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    manifest.dependencies["@blocess/app"] = tarballs["@blocess/app"];
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
    // @blocess/app が使う package も、registry ではなく tarball から入れる
    const workspace = join(directory, "pnpm-workspace.yaml");
    const overrides = PACKAGES.map((p) => `  "${p}": "${tarballs[p]}"`).join("\n");
    writeFileSync(workspace, `${readFileSync(workspace, "utf8")}overrides:\n${overrides}\n`);
  }
  return { name, directory };
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { from: { type: "string" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help || positionals.length !== 1) {
    console.log(USAGE);
    process.exit(values.help ? 0 : 1);
  }
  const { name, directory } = createProject({ target: positionals[0], from: values.from });
  console.log(`${directory} に project を作りました。

手元で動かす:
  cd ${positionals[0]}
  pnpm install
  cp .dev.vars.example .dev.vars
  pnpm dev

deploy の手順 (D1 の database「${name}」の作成、Cloudflare Access の設定) は README.md にあります。`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
