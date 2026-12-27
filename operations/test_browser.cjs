const assert = require("node:assert/strict");
const { chromium } = require(process.env.GZT_PLAYWRIGHT || "playwright");
const XLSX = require("./vendor/xlsx.full.min.js");
const fs = require("node:fs");
const path = require("node:path");
const M = require("./model.js");
const out =
  process.env.GZT_PREVIEW_OUTPUT ||
  path.resolve(__dirname, "../../gongzuotai-operations-preview");
fs.mkdirSync(out, { recursive: true });
const url = "http://127.0.0.1:18827/gongzuotai/";
const stamp = M.today();
const articleRows = [
  ["隔离验收虚构测试数据（不代表真实公众号）"],
  [
    "发布时间",
    "文章标题",
    "阅读人数",
    "阅读量",
    "推荐流量",
    "完读率",
    "分享",
    "收藏",
    "净增关注",
  ],
  [
    M.shiftDays(stamp, -1) + " 08:30",
    "测试：征信查询次数如何看",
    1200,
    1500,
    650,
    "58%",
    80,
    60,
    12,
  ],
  [
    M.shiftDays(stamp, -2) + " 19:20",
    "测试：银行审批中的负债率",
    800,
    940,
    200,
    "42%",
    32,
    23,
    4,
  ],
  [
    M.shiftDays(stamp, -3) + " 12:00",
    "测试：征信报告有哪些项目",
    2000,
    2400,
    1200,
    "65%",
    95,
    72,
    25,
  ],
  [
    M.shiftDays(stamp, -4),
    "测试：不良贷款逾期怎么理解",
    400,
    450,
    "",
    "35%",
    10,
    8,
    -2,
  ],
  [
    M.shiftDays(stamp, -5) + " 07:15",
    "测试：银行审批常见材料",
    600,
    720,
    180,
    "50%",
    0,
    3,
    0,
  ],
  [
    M.shiftDays(stamp, -85) + " 09:00",
    "测试：贷款利率变化",
    200,
    250,
    0,
    "",
    0,
    0,
    "",
  ],
];
function book(rows, type) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "测试数据");
  return Buffer.from(XLSX.write(wb, { type: "array", bookType: type }));
}
const excel = book(articleRows, "xlsx");
const legacy = book([articleRows[1], articleRows[2]], "biff8");
const csv = Buffer.from(
  "\ufeff日期,阅读人数,推荐流量,完读率,分享,收藏,净增关注\r\n" +
    stamp +
    ",1800,800,55%,80,50,15\r\n" +
    M.shiftDays(stamp, -1) +
    ",1000,200,45%,20,10,-2\r\n",
  "utf8",
);
fs.writeFileSync(path.join(out, "测试数据-文章统计.xlsx"), excel);
fs.writeFileSync(path.join(out, "测试数据-日统计.csv"), csv);
async function run() {
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 980 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const errors = [];
    const apiPosts = [];
    await context.route("**/*", (route) => {
      const request = route.request();
      if (!request.url().startsWith("http://127.0.0.1:18827/"))
        return route.abort();
      if (request.method() === "POST" && request.url().includes("/api/"))
        apiPosts.push(request.url());
      return route.continue();
    });
    await context.addInitScript(() =>
      localStorage.setItem(
        "gongzuotai-drafts-v1",
        JSON.stringify([
          {
            title: "保留历史草稿",
            body: "已有正文，不应丢失。",
            chars: 10,
            time: "12/01 12:00",
          },
        ]),
      ),
    );
    const page = await context.newPage();
    page.on("pageerror", (err) => errors.push(err.message));
    await page.goto(url + "#write", { waitUntil: "domcontentloaded" });
    await page
      .locator("#ops-storage-status")
      .getByText("数据和指令仅保存在当前浏览器。")
      .waitFor();
    assert.equal(
      await page.locator("#view-write h1").textContent(),
      "公众号运营中心",
    );
    assert.equal(await page.locator("#ed-body").isVisible(), false);
    assert.equal(
      await page
        .locator("#ops-kpis .ops-kpi strong")
        .allTextContents()
        .then((x) => x.every((v) => v === "缺失")),
      true,
    );
    await page.screenshot({
      path: path.join(out, "01-空数据-桌面.png"),
      fullPage: true,
    });
    const importFile = async (name, buffer) => {
      await page
        .locator("#ops-file")
        .setInputFiles({ name, mimeType: "application/octet-stream", buffer });
      await page.locator("#ops-import-commit").waitFor({ state: "visible" });
      await page.waitForFunction(
        () => !document.querySelector("#ops-import-commit").disabled,
      );
    };
    await importFile("测试数据-文章统计.xlsx", excel);
    assert.match(
      await page.locator("#ops-import-summary").textContent(),
      /识别 6 条可用记录/,
    );
    assert.equal(await page.locator("#ops-kind").inputValue(), "article");
    await page.locator("#ops-import-commit").click();
    await page.waitForFunction(() =>
      document.querySelector("#ops-file-status").textContent.includes("新增 6"),
    );
    assert.match(await page.locator("#ops-kpis").textContent(), /5,000/); // 30-day readers: 1200+800+2000+400+600
    await page.locator("#ops-import-commit").click();
    await page.waitForFunction(() =>
      document.querySelector("#ops-file-status").textContent.includes("相同 6"),
    );
    await importFile("测试旧版Excel.xls", legacy);
    await page.locator("#ops-import-commit").click();
    await page.waitForFunction(() =>
      document.querySelector("#ops-file-status").textContent.includes("相同 1"),
    );
    await importFile("测试数据-日统计.csv", csv);
    assert.equal(await page.locator("#ops-kind").inputValue(), "daily");
    await page.locator("#ops-import-commit").click();
    await page.waitForFunction(() =>
      document.querySelector("#ops-file-status").textContent.includes("新增 2"),
    );
    assert.match(await page.locator("#ops-kpis").textContent(), /2,800/);
    await page.locator("#ops-file").setInputFiles([
      {
        name: "测试数据-文章统计.xlsx",
        mimeType: "application/octet-stream",
        buffer: excel,
      },
      { name: "测试数据-日统计.csv", mimeType: "text/csv", buffer: csv },
    ]);
    await page.waitForFunction(
      () =>
        document.querySelector("#ops-sheet").value === "all" &&
        !document.querySelector("#ops-import-commit").disabled,
    );
    assert.match(
      await page.locator("#ops-import-summary").textContent(),
      /识别 8 条可用记录/,
    );
    await page.locator("#ops-import-commit").click();
    await page.waitForFunction(() =>
      document.querySelector("#ops-file-status").textContent.includes("相同 8"),
    );
    await page.locator("#ops-overview-kind").selectOption("article");
    assert.match(await page.locator("#ops-kpis").textContent(), /5,000/);
    await page.locator('[data-ops-days="90"]').click();
    assert.match(await page.locator("#ops-kpis").textContent(), /5,200/);
    await page.locator('[data-ops-days="30"]').click();
    await page.locator('.ops-tabs [data-ops-tab="analysis"]').click();
    assert.match(
      await page.locator("#ops-rankings").textContent(),
      /测试：征信报告有哪些项目/,
    );
    assert.match(
      await page.locator("#ops-comparison").textContent(),
      /高流量前25%/,
    );
    assert.match(await page.locator("#ops-times").textContent(), /未提供时刻/);
    await page.screenshot({
      path: path.join(out, "02-爆款分析-桌面.png"),
      fullPage: true,
    });
    await page.locator('.ops-tabs [data-ops-tab="instructions"]').click();
    await page.waitForFunction(() =>
      document.querySelector("#ops-instructions").value.includes("V2.2"),
    );
    await page.locator("#ops-version-name").fill("隔离测试版（不是正式V3.3）");
    await page
      .locator("#ops-instructions")
      .fill("测试创作指令：核实来源，使用实际数据。");
    await page.locator("#ops-save-version").click();
    await page.waitForFunction(() =>
      document
        .querySelector("#ops-version-message")
        .textContent.includes("已保存并启用"),
    );
    assert.match(
      await page.locator("#ops-versions").textContent(),
      /V3.3 待导入/,
    );
    await page.locator('.ops-tabs [data-ops-tab="topics"]').click();
    await page.locator("#ops-selected-title").fill("测试：征信异议申请");
    await page
      .locator("#ops-selected-source")
      .fill("https://example.com/fixture\n测试资料，待核实");
    await page.locator("#ops-copy-prompt").click();
    await page.waitForFunction(() =>
      document.getElementById("toast").textContent.includes("已复制"),
    );
    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(clipboard, /测试：征信异议申请/);
    assert.match(clipboard, /待核实/);
    assert.match(clipboard, /测试创作指令/);
    await page.locator('#side-nav [data-view="mine"]').click();
    assert.match(
      await page.locator("#mine-draft-list").textContent(),
      /保留历史草稿/,
    );
    await page
      .locator("#mine-draft-list")
      .getByRole("button", { name: "查看" })
      .click();
    await page.getByRole("dialog").getByText("已有正文，不应丢失。").waitFor();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "关闭" })
      .click();
    await page.locator('#side-nav [data-view="hot"]').click();
    assert.equal(await page.locator("#ks-input").isVisible(), true);
    await page.locator('#side-nav [data-view="gedai"]').click();
    assert.equal(await page.locator("#view-gedai h1").isVisible(), true);
    await page.locator('#side-nav [data-view="topics"]').click();
    await page
      .locator("#topic-grid")
      .getByRole("button", { name: "选题创作" })
      .first()
      .click();
    assert.equal(await page.locator("#ops-selected-title").isVisible(), true);
    assert.ok(await page.locator("#ops-selected-title").inputValue());
    await page.locator('#side-nav [data-view="titles"]').click();
    assert.equal(await page.locator("#tt-kw").isVisible(), true);
    await page.locator('#side-nav [data-view="import"]').click();
    await page.locator("#wechat-import-frame").waitFor({ state: "visible" });
    await page
      .frameLocator("#wechat-import-frame")
      .getByText("上传图文包", { exact: true })
      .waitFor({ state: "attached" });
    await page.reload();
    await page.waitForFunction(() =>
      document
        .querySelector("#ops-storage-status")
        .textContent.includes("数据和指令仅保存在当前浏览器"),
    );
    assert.match(await page.locator("#ops-kpis").textContent(), /2,800/);
    await page.locator('.ops-tabs [data-ops-tab="instructions"]').click();
    assert.equal(
      await page.locator("#ops-instructions").inputValue(),
      "测试创作指令：核实来源，使用实际数据。",
    );
    await page
      .locator("#ops-versions")
      .getByRole("button", { name: "启用此版本" })
      .first()
      .click();
    await page.waitForFunction(() =>
      document.querySelector("#ops-instructions").value.includes("V2.2"),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.ops-tabs [data-ops-tab="overview"]').click();
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    await page.screenshot({
      path: path.join(out, "03-数据总览-手机.png"),
      fullPage: true,
    });
    await page.locator('.ops-tabs [data-ops-tab="analysis"]').click();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    await page.screenshot({
      path: path.join(out, "04-爆款分析-手机.png"),
      fullPage: true,
    });
    await page.locator('.ops-tabs [data-ops-tab="topics"]').click();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    await page.screenshot({
      path: path.join(out, "05-智能选题-手机.png"),
      fullPage: true,
    });
    await page.locator('.ops-tabs [data-ops-tab="instructions"]').click();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    await page.screenshot({
      path: path.join(out, "06-创作指令-手机.png"),
      fullPage: true,
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(apiPosts, []);
    console.log(
      "PASS: real XLSX/XLS/CSV worker parsing, multi-file batch import, import preview, persisted metrics, repeated import, period filters, rankings, copy/versions, legacy drafts, existing nav/ZIP, mobile layout, no real writes.",
    );
  } finally {
    await browser.close();
  }
}
run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
