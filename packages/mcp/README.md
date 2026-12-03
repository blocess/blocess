# @blocess/mcp

[blocess](https://github.com/blocess/blocess) (業務フロー可視化ツール) の図を、AI Agent から読み書きするための MCP server です。
手元で stdio の server として動き、blocess の HTTP API を呼びます。

Agent の編集は、図を開いている画面に数秒で反映されます。

## 必要なもの

- Node.js 22 以降
- version 0.2.0 以降の `@blocess/app` で動いている blocess (手元の開発用 server、または deploy 先)

## 設定

### Claude Code

```sh
# 手元の開発用 server (pnpm dev) につなぐ
claude mcp add blocess --env BLOCESS_URL=http://127.0.0.1:5184 -- npx -y @blocess/mcp
```

### そのほかの client

```json
{
  "mcpServers": {
    "blocess": {
      "command": "npx",
      "args": ["-y", "@blocess/mcp"],
      "env": { "BLOCESS_URL": "http://127.0.0.1:5184" }
    }
  }
}
```

### 環境変数

| 名前 | 内容 |
| --- | --- |
| `BLOCESS_URL` | blocess の URL。`--url` でも指定できます |
| `BLOCESS_ACCESS_CLIENT_ID` | Cloudflare Access の service token の Client ID (deploy 先につなぐとき) |
| `BLOCESS_ACCESS_CLIENT_SECRET` | Cloudflare Access の service token の Client Secret |

## deploy 先につなぐ

deploy した blocess は Cloudflare Access の後ろにあるので、service token を使います。

1. Cloudflare Zero Trust で service token を作り、Client ID と Client Secret を控えます。
2. blocess の Access の application に、action が **Service Auth** の policy を足し、その service token を許可します。
3. 編集もさせる場合は、blocess の Worker の secret `EDITOR_SERVICE_TOKENS` に Client ID を入れます (複数ならカンマ区切り)。
   入れなければ、その service token は読むことだけができます。

   ```sh
   pnpm wrangler secret put EDITOR_SERVICE_TOKENS
   ```

4. MCP server に、URL と service token を渡します。

   ```sh
   claude mcp add blocess \
     --env BLOCESS_URL=https://<deploy 先> \
     --env BLOCESS_ACCESS_CLIENT_ID=<Client ID> \
     --env BLOCESS_ACCESS_CLIENT_SECRET=<Client Secret> \
     -- npx -y @blocess/mcp
   ```

Client Secret は、図を書き換えられる鍵です。repository に commit する設定 file には書かないでください。

## tool

| tool | 内容 |
| --- | --- |
| `list_diagrams` | 図の一覧と、接続している利用者が編集できるか |
| `get_diagram` | 図の内容 (入れ子の木)、編集に使う ID、確認したい点 |
| `create_diagram` | 新しい図を作る |
| `edit_diagram` | 複数の命令を 1 回で当てる。1 つでも失敗したら、図は変わらない |
| 命令ごとの tool | `add_block`、`update_block`、`connect`、`group_blocks` など 24 個。命令 1 つを当てる |

`edit_diagram` では、何かを作る命令に `as` で名前を付けると、あとの命令の ID の欄に `$名前` と書けます。

```json
{
  "diagramId": "…",
  "commands": [
    { "type": "update_block", "blockId": "…", "name": "見積もりを作る", "actor": "営業担当者" },
    { "type": "add_block", "afterBlockId": "…", "outcomeText": "見積書", "name": "契約する", "as": "contract" },
    { "type": "add_outcome", "blockId": "$contract", "text": "契約書", "recipient": "取引先" }
  ]
}
```

図の削除と、控えに戻す操作は、tool にしていません。画面から行います。

## 画面で編集しているとき

画面に未保存の変更が無ければ、Agent の編集はそのまま画面に出ます。
画面で入力している途中に Agent が編集した場合は、画面の次の保存が競合になり、読み直すかどうかを選ぶ表示が出ます。
