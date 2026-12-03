import { expect, test, type Page } from "@playwright/test";

/** 図の画面で、全カードの計測と描画が終わるまで待つ。 */
async function waitForCanvas(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("canvas[data-part=canvas]");
    return canvas?.dataset.measured === "true" && Number(canvas.dataset.paints ?? 0) > 0;
  });
}

async function createDiagram(page: Page, name: string): Promise<void> {
  await page.goto("/");
  await page.getByLabel("図の名前").fill(name);
  await page.getByRole("button", { name: "新しい図を作る" }).click();
  await waitForCanvas(page);
}

const status = (page: Page) => page.getByRole("status");
const uniqueName = (label: string) => `${label} ${Date.now()}`;

test("作った図に入力すると自動で保存され、開き直しても残っている", async ({ page }) => {
  const name = uniqueName("自動保存");
  await createDiagram(page, name);
  await expect(page.locator("[data-part=card]")).toHaveCount(1);

  const what = page.getByPlaceholder("何を").first();
  await what.click();
  await page.keyboard.type("雛形をダウンロードする");
  await expect(status(page)).toHaveText("保存済み");

  await page.reload();
  await waitForCanvas(page);
  await expect(page.getByPlaceholder("何を").first()).toHaveValue("雛形をダウンロードする");

  await page.goto("/");
  await expect(page.getByRole("link", { name })).toBeVisible();
});

test("名前を付けた控えに戻せる", async ({ page }) => {
  await createDiagram(page, uniqueName("控え"));
  const what = page.getByPlaceholder("何を").first();
  await what.click();
  await page.keyboard.type("よい状態");
  await expect(status(page)).toHaveText("保存済み");

  await page.getByRole("button", { name: "控え", exact: true }).click();
  await page.getByLabel("控えの名前").fill("見直し前");
  await page.getByRole("button", { name: "いまの内容を残す" }).click();
  await expect(page.locator(".dialog-name", { hasText: "見直し前" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "閉じる" }).click();

  await what.click();
  await page.keyboard.type("を壊した");
  await expect(what).toHaveValue("よい状態を壊した");

  page.on("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "控え", exact: true }).click();
  await page.locator(".dialog-items li", { hasText: "見直し前" }).getByRole("button", { name: "この内容に戻す" }).click();
  await expect(page.getByPlaceholder("何を").first()).toHaveValue("よい状態");
  await expect(status(page)).toHaveText("保存済み");
});

test("ほかの画面で更新されたら保存を止め、読み直すと新しい内容になる", async ({ page, context }) => {
  await createDiagram(page, uniqueName("競合"));
  const other = await context.newPage();
  await other.goto(page.url());
  await waitForCanvas(other);

  await other.getByPlaceholder("何を").first().click();
  await other.keyboard.type("先に保存した内容");
  await expect(status(other)).toHaveText("保存済み");

  await page.getByPlaceholder("何を").first().click();
  await page.keyboard.type("後から書いた内容");
  await expect(status(page)).toHaveText("ほかの画面で更新されました");
  await page.getByRole("button", { name: "読み直す" }).click();
  await expect(page.getByPlaceholder("何を").first()).toHaveValue("先に保存した内容");
  await expect(status(page)).toHaveText("保存済み");
});

test("書き出した JSON を読み込むと、同じ内容の別の図になる", async ({ page }) => {
  const name = uniqueName("書き出し");
  await createDiagram(page, name);
  await page.getByPlaceholder("何を").first().click();
  await page.keyboard.type("書き出す内容");
  await expect(status(page)).toHaveText("保存済み");
  const original = page.url();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "JSON を書き出す" }).click();
  const file = await (await download).path();

  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles({ name: "図.json", mimeType: "application/json", buffer: await (await import("node:fs/promises")).readFile(file) });
  await waitForCanvas(page);
  expect(page.url()).not.toBe(original);
  await expect(page.getByPlaceholder("何を").first()).toHaveValue("書き出す内容");
  await expect(page.getByLabel("図の名前")).toHaveValue(name);
});

test("登場人物の種別を変え、確認したい点からブロックに移動できる", async ({ page }) => {
  await createDiagram(page, uniqueName("登場人物"));
  await page.getByPlaceholder("誰が").first().click();
  await page.keyboard.type("取引先");
  await page.keyboard.press("Enter");

  await page.getByRole("button", { name: "登場人物", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("種別", { exact: true }).selectOption("external");
  await dialog.getByLabel("追加する登場人物の名前").fill("取引先");
  await dialog.getByRole("button", { name: "追加", exact: true }).click();
  await expect(dialog.locator(".banner")).toBeVisible(); // 同じ名前は登録できない
  await dialog.getByLabel("追加する登場人物の名前").fill("会計システム");
  await dialog.getByLabel("追加する登場人物の種別").selectOption("system");
  await dialog.getByRole("button", { name: "追加", exact: true }).click();
  await expect(dialog.locator(".actor-row")).toHaveCount(2);

  // handle を引きずって並び替える。矢印 key でも動かせる
  const names = dialog.locator(".dialog-items").getByLabel("登場人物の名前");
  await expect(names.first()).toHaveValue("取引先");
  const handle = dialog.getByRole("button", { name: "会計システム を並び替える" });
  const list = (await dialog.locator(".actor-canvas").boundingBox())!;
  const pixel = (x: number, y: number) =>
    dialog.locator(".actor-canvas").evaluate(
      (canvas: HTMLCanvasElement, at) => {
        const dpr = window.devicePixelRatio;
        return [...canvas.getContext("2d")!.getImageData(at.x * dpr, at.y * dpr, 1, 1).data];
      },
      { x, y },
    );
  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(list.x + 20, list.y + 20, { steps: 5 });
  // 引きずっている間は、行を複製せずに、半透明の ghost を canvas に描く
  await expect(dialog.locator(".actor-canvas")).toHaveClass(/is-dragging/);
  await expect(dialog.locator(".actor-row")).toHaveCount(2);
  const ghostAlpha = (await pixel(list.width - 4, 20))[3]!;
  expect(ghostAlpha).toBeGreaterThan(0);
  expect(ghostAlpha).toBeLessThan(255);
  await page.mouse.up();
  await expect(dialog.locator(".actor-canvas")).not.toHaveClass(/is-dragging/);
  // 描き直しは次の frame になるので、消えるまで待つ
  await expect.poll(async () => (await pixel(list.width - 4, 20))[3]).toBe(0);
  await expect(names.first()).toHaveValue("会計システム");
  await handle.press("ArrowDown");
  await expect(names.first()).toHaveValue("取引先");
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(status(page)).toHaveText("保存済み");

  // 「いつ」が未設定なので、確認したい点に 1 件出る
  await page.getByRole("button", { name: /確認したい点 1/ }).click();
  const panel = page.getByRole("complementary", { name: "確認したい点" });
  await expect(panel).toContainText("「いつ」が未設定です");
  await panel.getByRole("button", { name: /「いつ」が未設定です/ }).click();
  await expect(page.locator("[data-part=finding]")).toBeVisible();
});

test("レーン表示に切り替えると、登場人物ごとの行に並び、開き直しても表示を覚えている", async ({ page }) => {
  await createDiagram(page, uniqueName("レーン"));
  await page.getByPlaceholder("誰が").first().click();
  await page.keyboard.type("営業担当者");
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveText("保存済み");

  const paints = () => page.evaluate(() => Number(document.querySelector<HTMLCanvasElement>("canvas[data-part=canvas]")?.dataset.paints));
  const before = await paints();
  await page.getByRole("button", { name: "レーン", exact: true }).click();
  await expect(page.getByRole("button", { name: "レーン", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(paints).toBeGreaterThan(before);
  // レーン表示でも、その場で入力できる
  await page.getByPlaceholder("何を").first().click();
  await page.keyboard.type("書類を提出する");
  await expect(status(page)).toHaveText("保存済み");

  await page.reload();
  await waitForCanvas(page);
  await expect(page.getByRole("button", { name: "レーン", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByPlaceholder("何を").first()).toHaveValue("書類を提出する");
});

test("分解したブロックを、全部閉じる・全部開くで開閉できる", async ({ page }) => {
  await createDiagram(page, uniqueName("開閉"));
  await page.getByRole("button", { name: "中を開く (分解)" }).click();
  await expect(page.locator("[data-part=frame-head]")).toHaveCount(1);
  await page.getByRole("button", { name: "全部閉じる" }).click();
  await expect(page.locator("[data-part=frame-head]")).toHaveCount(0);
  await expect(page.locator("[data-part=card][data-parent]")).toHaveCount(1);
  await page.getByRole("button", { name: "全部開く" }).click();
  await expect(page.locator("[data-part=frame-head]")).toHaveCount(1);
});

test("登場人物のアイコン (emoji・Material Symbols・画像) を変えられ、開き直しても残る", async ({ page }) => {
  await createDiagram(page, uniqueName("アイコン"));
  await page.getByPlaceholder("誰が").first().click();
  await page.keyboard.type("取引先");
  await page.keyboard.press("Enter");
  const avatar = page.locator("[data-part=card] .blc-avatar").first();
  // 何も指定しなければ、ID から決まる模様になる
  await expect(avatar.locator("svg rect").first()).toBeAttached();

  await page.getByRole("button", { name: "登場人物", exact: true }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "登場人物" });
  // 一覧のアイコンを押すと、アイコンを変える dialog が開く
  const openStyle = () => dialog.getByRole("button", { name: "取引先 のアイコンを変える" }).click();
  const style = page.getByRole("dialog", { name: "取引先 のアイコン" });
  const decide = style.getByRole("button", { name: "決定" });
  await expect(dialog.getByLabel("アイコンの種類")).toHaveCount(0);

  await openStyle();
  await style.getByRole("radio", { name: "emoji" }).click();
  await expect(decide).toBeDisabled();
  // 一覧を日本語で絞り込んで選ぶ
  await style.getByLabel("emoji を検索").fill("オフィスビル");
  await style.getByRole("option", { name: "オフィスビル", exact: true }).click();
  // 決定するまでは、見本だけが変わる
  await expect(style.locator("[data-part=avatar-emoji]")).toHaveText("🏢");
  await expect(avatar.locator("[data-part=avatar-emoji]")).toHaveCount(0);
  await decide.click();
  await expect(style).toBeHidden();
  await expect(avatar.locator("[data-part=avatar-emoji]")).toHaveText("🏢");

  // キャンセルすると変わらない
  await openStyle();
  await style.getByRole("radio", { name: "自動" }).click();
  await style.getByRole("button", { name: "キャンセル" }).click();
  await expect(avatar.locator("[data-part=avatar-emoji]")).toHaveText("🏢");

  await openStyle();
  await style.getByRole("radio", { name: "Material Symbols" }).click();
  await expect(style.getByRole("option").first()).toBeVisible();
  await style.getByLabel("Material Symbols を検索").fill("no_such_icon_name");
  await expect(style.locator(".icon-grid")).toContainText("見つかりません");
  await expect(decide).toBeDisabled();
  await style.getByLabel("Material Symbols を検索").fill("support agent");
  await style.getByRole("option", { name: "support_agent", exact: true }).click();
  await expect(style.getByLabel("色", { exact: true })).toHaveCount(0);
  await decide.click();
  await expect(avatar.locator(".blc-icon")).toHaveText("support_agent");

  await openStyle();
  await style.getByRole("radio", { name: "画像" }).click();
  // 1 x 1 の PNG
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  await style.getByLabel("アイコンの画像").setInputFiles({ name: "icon.png", mimeType: "image/png", buffer: png });
  await decide.click();
  await expect(avatar.locator("img")).toHaveAttribute("src", /^data:image\/webp;base64,/);
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(status(page)).toHaveText("保存済み");

  await page.reload();
  await waitForCanvas(page);
  await expect(page.locator("[data-part=card] .blc-avatar img").first()).toHaveAttribute("src", /^data:image\/webp;base64,/);
});

test("メニューのズームイン・ズームアウト・ズームリセットで拡大率が変わる", async ({ page }) => {
  await createDiagram(page, uniqueName("ズーム"));
  const reset = page.getByRole("button", { name: "ズームリセット" });
  await expect(reset).toContainText("100%");
  await page.getByRole("button", { name: "ズームイン" }).click();
  await expect(reset).toContainText("125%");
  await page.getByRole("button", { name: "ズームアウト" }).click();
  await page.getByRole("button", { name: "ズームアウト" }).click();
  await expect(reset).toContainText("80%");
  await reset.click();
  await expect(reset).toContainText("100%");
  // 拡大しても、その場で入力できる
  await page.getByRole("button", { name: "ズームイン" }).click();
  await page.getByPlaceholder("何を").first().click();
  await page.keyboard.type("拡大したまま入力");
  await expect(page.getByPlaceholder("何を").first()).toHaveValue("拡大したまま入力");
});

test("ほかから命令で編集されると、開いている画面が読み直さずに追いつく", async ({ page }) => {
  await createDiagram(page, uniqueName("外からの編集"));
  await expect(page.locator("[data-part=card]")).toHaveCount(1);
  const id = decodeURIComponent(new URL(page.url()).hash.replace("#/d/", ""));
  const { diagram } = (await (await page.request.get(`/api/diagrams/${id}`)).json()) as { diagram: { rootIds: string[] } };
  const first = diagram.rootIds[0];

  // AI Agent (MCP server) が送るのと同じ request
  const response = await page.request.post(`/api/diagrams/${id}/commands`, {
    data: {
      commands: [
        { type: "update_block", blockId: first, name: "雛形の準備", actor: "経理チーム" },
        { type: "add_block", afterBlockId: first, outcomeText: "雛形を共有する", name: "入力と提出" },
      ],
    },
  });
  expect(response.status()).toBe(200);

  await expect(page.locator("[data-part=card]")).toHaveCount(2);
  await expect(page.locator('[data-part=card] input[data-part=name][value="入力と提出"]')).toHaveCount(1);
  await expect(status(page)).toHaveText("保存済み");

  // 取り込んだあとも、この画面から続けて編集して保存できる (version が追いついている)
  const what = page.getByPlaceholder("何を").first();
  await what.click();
  await page.keyboard.type("雛形を用意する");
  await expect(status(page)).toHaveText("保存済み");
  const { outline } = (await (await page.request.get(`/api/diagrams/${id}/outline`)).json()) as {
    outline: { blocks: { name?: string; what?: string }[] };
  };
  expect(outline.blocks[0]).toMatchObject({ name: "雛形の準備", what: "雛形を用意する" });
});
