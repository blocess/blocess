# __NAME__

[blocess](https://www.npmjs.com/package/@blocess/app) (業務フロー可視化ツール) を Cloudflare Workers に deploy するための project です。
画面と API は `@blocess/app` が持っていて、この project は設定だけを持ちます。

## 手元で動かす

```sh
pnpm install
cp .dev.vars.example .dev.vars
pnpm dev
```

表示された URL を Chrome 157 以降で開きます (描画に HTML-in-Canvas を使うため)。
データは `.wrangler/` の中の手元用の D1 に入ります。

## deploy

1. D1 の database を作り、表示された `database_id` を `wrangler.jsonc` に書きます。

   ```sh
   pnpm wrangler d1 create __NAME__
   ```

2. 表を作ります。

   ```sh
   pnpm migrate
   ```

3. deploy します。

   ```sh
   pnpm run deploy
   ```

4. Cloudflare Zero Trust で、deploy した URL を対象にした Access の application を作ります。
   閲覧できる人を policy で決めます。

5. 認証の設定を secret として入れます。

   ```sh
   pnpm wrangler secret put ACCESS_TEAM_DOMAIN  # 例: example.cloudflareaccess.com
   pnpm wrangler secret put ACCESS_AUD          # Access の application の AUD tag
   pnpm wrangler secret put EDITOR_EMAILS       # 編集できる人の email (複数ならカンマ区切り)
   ```

`ACCESS_TEAM_DOMAIN` を設定するまでは、deploy した Worker は誰の request も受け付けません。

## blocess を新しくする

```sh
pnpm update @blocess/app
pnpm migrate
pnpm run deploy
```
