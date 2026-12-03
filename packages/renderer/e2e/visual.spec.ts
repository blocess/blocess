import { expect, test, type Page } from "@playwright/test";

/** 見本データを開き、全カードの計測と描画が終わるまで待つ。 */
async function open(page: Page, query: string): Promise<void> {
  await page.goto(`/?${query}`);
  await page.waitForFunction(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("canvas[data-part=canvas]");
    return canvas?.dataset.measured === "true" && Number(canvas.dataset.paints ?? 0) > 0 && document.fonts.status === "loaded";
  });
}

const cases: [name: string, query: string][] = [
  ["empty", "fixture=empty"],
  ["invoice-collapsed", "fixture=invoice"],
  ["invoice-expanded", "fixture=invoice&expanded=all"],
  ["invoice-readonly", "fixture=invoice&expanded=all&readonly=1"],
  ["chain16", "fixture=chain16"],
  ["nested-collapsed", "fixture=nested"],
  ["nested-expanded", "fixture=nested&expanded=all"],
  ["zoomed", "fixture=invoice&expanded=all&view=-200,-150,2"],
  ["findings", "fixture=invoice&expanded=all&findings=1"],
  ["join", "fixture=join"],
  ["compact", "fixture=invoice&expanded=all&view=60,40,0.4"],
  ["compact-big300", "fixture=big300"],
  ["lanes-collapsed", "fixture=invoice&mode=lanes"],
  ["lanes-expanded", "fixture=invoice&expanded=all&mode=lanes"],
];

for (const [name, query] of cases) {
  test(`見た目: ${name}`, async ({ page }) => {
    await open(page, query);
    await expect(page).toHaveScreenshot(`${name}.png`);
  });
}

test("空のブロックから、+ で次のブロックを作り、その場で入力できる", async ({ page }) => {
  await open(page, "fixture=empty&view=40,40,1");
  await expect(page.locator("[data-part=card]")).toHaveCount(1);

  // canvas に描かれた + を、実際の mouse 操作で押す
  await page.getByRole("button", { name: "次のブロックを追加" }).click();
  await expect(page.locator("[data-part=card]")).toHaveCount(2);

  const what = page.getByPlaceholder("何を").first();
  await what.click();
  await page.keyboard.type("雛形をダウンロードする");
  await expect(what).toHaveValue("雛形をダウンロードする");

  const who = page.getByPlaceholder("誰が").first();
  await who.click();
  await page.keyboard.type("経理チーム");
  await page.keyboard.press("Enter");
  await expect(who).toHaveValue("経理チーム");

  // 新しいブロックの「いつ」は、元のブロックの成果につながっている
  await page.getByPlaceholder("成果").first().fill("雛形を共有する");
  await expect(page.locator("[data-part=card]").nth(1)).toContainText("「雛形を共有する」 のあと");
  await expect(page).toHaveScreenshot("edited.png");
});

test("成果の + を引きずると、既存のブロックにつながる", async ({ page }) => {
  await open(page, "fixture=invoice&expanded=all&view=40,40,1");
  const target = page.locator('[data-part=card]:has(input[data-part=name][value="雛形の準備"])');
  await expect(target.locator("[data-trigger-id]")).toHaveCount(2);
  const handle = page
    .locator('[data-part=card]:has(input[data-part=name][value="顧客アカウントを発行する"])')
    .getByRole("button", { name: "次のブロックを追加" });
  const from = (await handle.boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 20, { steps: 8 });
  await page.mouse.up();
  await expect(target.locator("[data-trigger-id]")).toHaveCount(3);
  await expect(target).toContainText("「削除予定リストに追加する」 のあと");
});

test("親を閉じると 1 枚のブロックになり、開くと枠になる", async ({ page }) => {
  await open(page, "fixture=invoice&view=40,40,1");
  await expect(page.locator("[data-part=card]")).toHaveCount(3);
  const openButton = page.getByRole("button", { name: "開く", exact: true });
  const name = page.getByPlaceholder("業務の名前");
  const fontSize = (): Promise<string> => name.evaluate((element) => getComputedStyle(element).fontSize);
  const closed = { button: await openButton.boundingBox(), name: await name.boundingBox(), fontSize: await fontSize() };
  await openButton.click();
  await expect(page.locator("[data-part=card]")).toHaveCount(4);
  await expect(page.locator("[data-part=frame-head]")).toHaveCount(1);
  // 開閉しても、見出しの名前の位置は動かない
  const closeButton = page.getByRole("button", { name: "閉じる", exact: true });
  const opened = { button: await closeButton.boundingBox(), name: await name.boundingBox() };
  // 開閉のボタンは右端にあるので、横の位置は枠の幅で変わる。縦の位置は動かない
  expect(opened.button?.y).toBe(closed.button?.y);
  expect({ x: opened.name?.x, y: opened.name?.y, height: opened.name?.height }).toEqual({
    x: closed.name?.x,
    y: closed.name?.y,
    height: closed.name?.height,
  });
  expect(await fontSize()).toBe(closed.fontSize);
  await closeButton.click();
  await expect(page.locator("[data-part=card]")).toHaveCount(3);
});

test("閲覧者の画面では、追加や削除の操作が出ない", async ({ page }) => {
  await open(page, "fixture=invoice&expanded=all&readonly=1");
  await expect(page.getByRole("button", { name: "次のブロックを追加" })).toHaveCount(0);
  await expect(page.getByPlaceholder("何を").first()).not.toBeEditable();
});

test("詳細を開いて所要時間・費用・課題を入れると、閉じた状態でも要約が見える", async ({ page }) => {
  await open(page, "fixture=empty&view=40,40,1");
  const card = page.locator("[data-part=card]");
  await card.getByRole("button", { name: "詳細" }).click();

  await card.getByLabel("所要時間", { exact: true }).click();
  await page.keyboard.type("1.5");
  await card.getByLabel("所要時間の単位").selectOption("hour");
  await card.getByLabel("費用").click();
  await page.keyboard.type("3000");
  await card.getByPlaceholder("課題").click();
  await page.keyboard.type("差し戻しが多い");
  await card.getByRole("button", { name: "道具・資料を追加" }).click();
  await card.getByPlaceholder("名前", { exact: true }).fill("請求書の雛形");
  await expect(page).toHaveScreenshot("details-open.png");

  await card.getByRole("button", { name: "詳細" }).click();
  await expect(card.getByRole("button", { name: "詳細" })).toContainText("詳細: 所要 1.5時間 / 3,000円 / 課題あり / 資料 1");
});

test("ブロックを選んで「まとめる」と、新しい親の枠で包まれる", async ({ page }) => {
  await open(page, "fixture=chain16");
  const card = (name: string) => page.locator(`[data-part=card]:has(input[data-part=name][value="${name}"])`);
  const mark = (name: string) => card(name).getByRole("button", { name: "選択をやめる" });
  // 選ぶ前は印 (checkbox) が無く、入力欄を押しても選ばれない
  await expect(mark("手順 2")).toHaveCount(0);
  await card("手順 2").locator("input[data-part=name]").click();
  await expect(page.getByRole("toolbar")).toHaveCount(0);
  // 何もない場所 (「誰が」の見出し) を押すと選ばれ、印が出る。印を押すと外れる
  await card("手順 2").getByText("誰が", { exact: true }).click();
  await expect(mark("手順 2")).toHaveCount(1);
  await expect(card("手順 2")).toHaveAttribute("data-selected", "");
  await mark("手順 2").click();
  await expect(page.getByRole("toolbar")).toHaveCount(0);
  // もう一度何もない場所を押しても外れる
  await card("手順 2").getByText("誰が", { exact: true }).click();
  await card("手順 2").getByText("誰が", { exact: true }).click();
  await expect(page.getByRole("toolbar")).toHaveCount(0);
  await card("手順 2").getByText("誰が", { exact: true }).click();
  await card("手順 3").getByText("誰が", { exact: true }).click();
  await expect(page.getByRole("toolbar")).toContainText("2 個を選択中");
  await page.getByRole("button", { name: "まとめる", exact: true }).click();
  await expect(page.locator("[data-part=frame-head]")).toHaveCount(1);
  await expect(page.getByRole("toolbar")).toHaveCount(0);
  await expect(page.locator("[data-part=card]")).toHaveCount(16);
});

test("成果に紐づく「いつ」を 2 つ選んで束ね、解ける", async ({ page }) => {
  await open(page, "fixture=join&view=40,40,1");
  const card = page.locator('[data-part=card]:has(input[data-part=name][value="契約する"])');
  await expect(card.locator("[data-trigger-id]")).toHaveCount(2);
  for (const box of await card.getByRole("checkbox", { name: "束ねる対象に選ぶ" }).all()) await box.check();
  await card.getByRole("button", { name: /束ねる/ }).click();
  await expect(card.locator("[data-trigger-id]")).toHaveCount(1);
  await expect(card).toContainText("「見積書」 と 「与信の結果」 がすべてそろったあと");
  await expect(page).toHaveScreenshot("bundled.png");
  await card.getByRole("button", { name: "束ねを解く" }).click();
  await expect(card.locator("[data-trigger-id]")).toHaveCount(2);
});

test("成果の渡し先を、登場人物から選べる", async ({ page }) => {
  await open(page, "fixture=empty&view=40,40,1");
  const card = page.locator("[data-part=card]");
  await card.getByPlaceholder("誰が").click();
  await page.keyboard.type("取引先");
  await page.keyboard.press("Enter");
  await card.getByRole("button", { name: "成果を追加" }).click();
  await card.getByRole("button", { name: "渡し先を決める" }).click();
  await card.getByLabel("渡し先", { exact: true }).selectOption({ label: "取引先" });
  await expect(card.getByLabel("渡し先", { exact: true })).toHaveValue(/.+/);
  await expect(card.getByRole("button", { name: "渡し先を決める" })).toHaveCount(0);
});

test("scroll で移動し、Cmd を押しながらの scroll で拡大縮小し、何もない場所を引きずると移動する", async ({ page }) => {
  await open(page, "fixture=invoice&expanded=all&view=40,40,1");
  const canvas = page.locator("canvas[data-part=canvas]");
  const scale = async () => Number(await canvas.getAttribute("data-scale"));
  const card = page.locator('[data-part=card]:has(input[data-part=name][value="雛形の準備"])');
  const before = (await card.boundingBox()) as { x: number; y: number; width: number };

  // scroll は、その分だけ図を動かす (拡大率は変わらない)
  await page.mouse.move(before.x, before.y);
  await page.mouse.wheel(30, 50);
  await expect.poll(async () => (await card.boundingBox())?.y).toBeCloseTo(before.y - 50, 0);
  expect((await card.boundingBox())?.x).toBeCloseTo(before.x - 30, 0);
  expect(await scale()).toBe(1);
  await page.mouse.wheel(-30, -50);
  await expect.poll(async () => (await card.boundingBox())?.y).toBeCloseTo(before.y, 0);

  // Cmd を押しながらの scroll は、pointer の位置を中心に拡大する: pointer の下にある点は動かない
  await page.keyboard.down("Meta");
  await page.mouse.wheel(0, -200);
  await expect.poll(scale).toBeGreaterThan(1.2);
  const zoomed = (await card.boundingBox()) as { x: number; y: number; width: number };
  expect(Math.abs(zoomed.x - before.x)).toBeLessThan(1);
  expect(Math.abs(zoomed.y - before.y)).toBeLessThan(1);
  expect(zoomed.width).toBeGreaterThan(before.width * 1.2);

  // 小さくすると簡略表示になる
  await page.mouse.wheel(0, 900);
  await expect.poll(scale).toBeLessThan(0.45);
  await expect(page.locator("[data-part=root]")).toHaveAttribute("data-compact", "");
  await page.keyboard.up("Meta");

  // 何もない場所 (右下) を引きずると、その分だけ動く
  const from = (await card.boundingBox()) as { x: number; y: number };
  await page.mouse.move(1200, 760);
  await page.mouse.down();
  await page.mouse.move(1100, 700, { steps: 4 });
  await page.mouse.up();
  const moved = (await card.boundingBox()) as { x: number; y: number };
  expect(Math.round(moved.x - from.x)).toBe(-100);
  expect(Math.round(moved.y - from.y)).toBe(-60);
});

test("操作のアイコンは、カードに pointer を載せている間だけ見える", async ({ page }) => {
  await open(page, "fixture=invoice&expanded=all&view=40,40,1");
  const card = page.locator('[data-part=card]:has(input[data-part=name][value="雛形の準備"])');
  const other = page.locator('[data-part=card]:has(input[data-part=name][value="入力と提出"])');
  const opacity = (target: typeof card) =>
    target.getByRole("button", { name: "次のブロックを追加" }).first().evaluate((element) => getComputedStyle(element).opacity);
  expect(await opacity(card)).toBe("0");
  await card.hover({ position: { x: 120, y: 12 } });
  expect(await opacity(card)).toBe("1");
  expect(await opacity(other)).toBe("0");
  await expect(page).toHaveScreenshot("hover-actions.png");
  // 確認したい点の印も同じ
  await open(page, "fixture=invoice&expanded=all&findings=1&view=40,40,1");
  const badge = page.locator("[data-part=card] [data-part=finding]").first();
  expect(await badge.evaluate((element) => getComputedStyle(element).opacity)).toBe("0");
  await badge.hover();
  expect(await badge.evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
  await page.mouse.move(1270, 790);
  // カードの中を入力している間は、pointer が離れても見える
  await card.locator("input[data-part=name]").focus();
  await page.mouse.move(1270, 790);
  expect(await opacity(card)).toBe("1");
});
