import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createProject, isValidName } from "../index.js";

// 試しに作る場所は repository の tmp/ (Git の管理対象外) の中にする
const TMP = fileURLToPath(new URL("../../../tmp/", import.meta.url));
mkdirSync(TMP, { recursive: true });
const work = mkdtempSync(join(TMP, "create-blocess-"));
after(() => rmSync(work, { recursive: true, force: true }));

test("Worker の名前に使えない名前を断る", () => {
  assert.equal(isValidName("flow-app"), true);
  assert.equal(isValidName("Flow"), false);
  assert.equal(isValidName("flow_app"), false);
  assert.equal(isValidName("-flow"), false);
  assert.throws(() => createProject({ target: join(work, "Bad_Name") }), /名前に使えません/);
});

test("directory の名前を、project・Worker・D1 の database の名前にして作る", () => {
  const { name, directory } = createProject({ target: join(work, "flow-app") });
  assert.equal(name, "flow-app");
  const read = (file) => readFileSync(join(directory, file), "utf8");
  const manifest = JSON.parse(read("package.json"));
  assert.equal(manifest.name, "flow-app");
  assert.match(manifest.dependencies["@blocess/app"], /^\^\d+\.\d+\.\d+$/);
  assert.match(manifest.scripts.dev, /migrations apply flow-app --local/);
  assert.match(read("wrangler.jsonc"), /"name": "flow-app"/);
  assert.match(read("wrangler.jsonc"), /"database_name": "flow-app"/);
  assert.equal(existsSync(join(directory, ".gitignore")), true);
  assert.equal(existsSync(join(directory, "_gitignore")), false);
  for (const file of ["package.json", "wrangler.jsonc", "README.md", "index.html"]) {
    assert.doesNotMatch(read(file), /__NAME__|__VERSION__/);
  }
  assert.doesNotMatch(read("pnpm-workspace.yaml"), /overrides/);
});

test("空でない directory には作らない", () => {
  const target = join(work, "taken");
  mkdirSync(target);
  writeFileSync(join(target, "note.txt"), "x");
  assert.throws(() => createProject({ target }), /空ではありません/);
  assert.equal(readFileSync(join(target, "note.txt"), "utf8"), "x");
});

test("--from を指定すると、registry の代わりに tarball から入れる設定になる", () => {
  const pack = join(work, "pack");
  mkdirSync(pack);
  for (const name of ["app", "renderer", "layout", "core"]) writeFileSync(join(pack, `blocess-${name}-0.1.0.tgz`), "");
  const { directory } = createProject({ target: join(work, "local-app"), from: pack });
  const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  assert.equal(manifest.dependencies["@blocess/app"], `file:${join(pack, "blocess-app-0.1.0.tgz")}`);
  const workspace = readFileSync(join(directory, "pnpm-workspace.yaml"), "utf8");
  for (const name of ["app", "renderer", "layout", "core"]) assert.match(workspace, new RegExp(`"@blocess/${name}": "file:`));
  rmSync(join(pack, "blocess-core-0.1.0.tgz"));
  assert.throws(() => createProject({ target: join(work, "missing"), from: pack }), /blocess-core-\*\.tgz がありません/);
});
