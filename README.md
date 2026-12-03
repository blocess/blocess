# blocess

業務フローを可視化するツールです。「いつ・誰が・何を・成果」を項目として入力し、業務のブロックをその場で開いて、中の手順を見られます。

Cloudflare Workers と D1 で動きます。図の描画に HTML-in-Canvas を使うため、**Chrome 157 以降**が必要です。

## Getting started

必要なもの:

- Node.js 26 と pnpm 12 ([mise](https://mise.jdx.dev/) を使う場合は `mise install` で揃います)
- Chrome 157 以降

### この repository を手元で動かす

```sh
git clone https://github.com/blocess/blocess.git
cd blocess
pnpm install

cd packages/app
cp .dev.vars.example .dev.vars
pnpm dev
```

<http://127.0.0.1:5184/> を Chrome で開きます。

- データは `packages/app/.wrangler/` の中の手元用の D1 に入ります。Cloudflare の account は要りません。
- 手元では、`.dev.vars` の `DEV_USER_EMAIL` の人として扱われます。`EDITOR_EMAILS` に入っている email の人だけが編集できます。

### deploy 用の project を作る

deploy するときは、この repository ではなく、`@blocess/app` を読み込むだけの別の project を作ります。

```sh
pnpm create blocess my-flow
```

> [!NOTE]
> package はまだ npm に公開していません。公開するまでは、この repository で tarball を作って、そこから project を作ります。
>
> ```sh
> for p in core layout renderer app; do (cd packages/$p && pnpm pack --pack-destination ../../tmp/pack); done
> node packages/create-blocess/index.js ../my-flow --from tmp/pack
> ```

D1 の作成、Cloudflare Access の設定、deploy の手順は、作った project の `README.md` にあります。

## package

| package | 内容 |
| --- | --- |
| [`@blocess/core`](packages/core) | 図のデータと、それを変える操作 |
| [`@blocess/layout`](packages/layout) | ブロックとパスの配置の計算 |
| [`@blocess/renderer`](packages/renderer) | HTML-in-Canvas での描画と、その場での編集 |
| [`@blocess/app`](packages/app) | 画面と API (Cloudflare Workers、D1、Cloudflare Access) |
| [`create-blocess`](packages/create-blocess) | deploy 用の project を作る |

## 開発

```sh
pnpm typecheck   # 型検査
pnpm test        # 単体の test

# 画面の test (install 済みの Chrome を使う)
pnpm --filter @blocess/renderer test:visual
pnpm --filter @blocess/app test:e2e
```

`@blocess/renderer` だけを見本の図で確かめるときは、`packages/renderer` で `pnpm dev` を実行し、<http://127.0.0.1:5183/> を開きます。

## License

[MIT](LICENSE)
