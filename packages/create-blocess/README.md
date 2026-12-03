# create-blocess

blocess (業務フロー可視化ツール) を Cloudflare Workers に deploy するための project を作ります。

```sh
pnpm create blocess my-flow
```

作った project は `@blocess/app` を読み込むだけの薄いもので、設定 (Worker の名前、D1 の database、Cloudflare Access) だけを持ちます。
手元での動かし方と deploy の手順は、作った project の `README.md` にあります。

## 公開していない変更を試す

この repository での変更を npm に公開する前に試すときは、`--from` に、`pnpm pack` で作った tarball の directory を渡します。

```sh
# blocess の repository で
for p in core layout renderer app; do (cd packages/$p && pnpm pack --pack-destination ../../tmp/pack); done
node packages/create-blocess/index.js ../my-flow --from tmp/pack
```
