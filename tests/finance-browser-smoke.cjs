/* Optional Playwright smoke tests on an isolated local demo server. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { createServer } = require("node:net");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer();
    s.on("error", rej);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });
const key = () => randomBytes(32).toString("hex");
(async () => {
  const port = await freePort(),
    origin = "http://127.0.0.1:" + port,
    owner = key(),
    staff = key();
  const child = spawn(process.execPath, ["app.js"], {
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: "development",
      APP_MODE: "demo",
      OPERATIONS_DEMO: "1",
      MONGO_URI: "",
      PUBLIC_ORIGIN: origin,
      TRUST_PROXY: "0",
      ADMIN_KEY: owner,
      STAFF_KEY: staff,
      SESSION_SECRET: key(),
      HIMALAYATRAIL_URL: "",
    },
    stdio: "ignore",
  });
  let browser;
  const captures = process.env.BROWSER_SCREENSHOT_DIR;
  try {
    let ready = false;
    for (let i = 0; i < 80; i++) {
      try {
        if ((await fetch(origin + "/api/health")).ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready);
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : {}),
      ...(process.env.CHROMIUM_NO_SANDBOX === "1"
        ? { args: ["--no-sandbox", "--disable-dev-shm-usage"] }
        : {}),
    });
    const page = await browser.newPage({
        viewport: { width: 1366, height: 900 },
        acceptDownloads: true,
      }),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (
        m.type() === "error" &&
        /Content Security Policy|Uncaught|Refused to apply/.test(m.text())
      )
        errors.push(m.text());
    });
    const shot = async (name) => {
      if (captures) {
        fs.mkdirSync(captures, { recursive: true });
        await page.screenshot({
          path: path.join(captures, name),
          fullPage: true,
        });
      }
    };
    const nav = (name) =>
      page.locator("#nav").getByRole("button", { name, exact: true }).click();
    const state = () =>
      page.evaluate(
        async () => await (await fetch("/api/admin/operations/state")).json(),
      );
    const act = (a, b) =>
      page.evaluate(
        async ({ a, b }) => {
          const csrf = (await (await fetch("/api/admin/session")).json()).csrf;
          const r = await fetch("/api/admin/operations/actions/" + a, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-csrf-token": csrf,
            },
            body: JSON.stringify(b),
          });
          const data = await r.json();
          if (!r.ok) throw Error(data.error);
          return data.id;
        },
        { a, b },
      );
    const dialog = page.locator("#editor"),
      input = (name) => dialog.locator('[name="' + name + '"]');
    const save = async () => {
      await dialog.locator("#saveButton").click();
      await dialog.waitFor({ state: "hidden" });
    };
    await page.goto(origin + "/operations");
    await page.locator("[name=key]").fill(owner);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await nav("Costing");
    const raw = (await state()).stock.find((i) => i.kind === "raw");
    await page
      .locator("#content tr")
      .filter({ hasText: raw.code })
      .getByRole("button", { name: "Set opening cost", exact: true })
      .click();
    await input("unitCost").fill("100");
    await input("note").fill("Verified sample opening count");
    await save();
    const date = new Date().toISOString().slice(0, 10);
    const sku = await act("product-create", {
      sku: "FIN-BROWSER",
      name: "Test financial tee",
      price: "500",
    });
    const j = await act("job-create", {
      productId: sku,
      quantity: 4,
      manufacturing: "in-house",
      dueDate: date,
      allocations: [],
    });
    await act("material-issue", {
      jobId: j,
      stockId: raw.id,
      quantity: 2,
      reference: "FIN-MAT",
    });
    await act("expense-create", {
      jobId: j,
      amount: "40",
      category: "labour",
      reference: "FIN-LAB",
      date,
    });
    for (const stage of ["cutting", "stitching", "finishing", "qc"])
      await act("job-stage", { id: j, stage });
    await act("job-qc", { id: j, accepted: 4, rejected: 0, rework: 0 });
    const job = (await state()).jobs.find((x) => x.id === j);
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page
      .locator("#content tr")
      .filter({ hasText: job.number })
      .getByRole("button", { name: "Approve cost", exact: true })
      .click();
    await input("basis").fill("Reviewed material and labour");
    await input("reviewed").check();
    await save();
    await act("job-stage", { id: j, stage: "completed" });
    const o = await act("quote-create", {
      customerId: (await state()).customers[0].id,
      salesType: "retail",
      source: "walk-in",
      dueDate: date,
      lines: [{ productId: sku, quantity: 2, unitPrice: "500" }],
    });
    await act("order-confirm", { id: o });
    const order = (await state()).orders.find((x) => x.id === o);
    await act("order-deliver", {
      id: o,
      reference: "FIN-DISPATCH",
      lines: [{ lineId: order.lines[0].id, quantity: 2 }],
    });
    await act("payment-create", {
      orderId: o,
      amount: "500",
      method: "cash",
      reference: "FIN-CASH",
      date,
    });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page
      .locator("#content tr")
      .filter({ hasText: job.number })
      .getByText("NPR 240.00", { exact: true })
      .waitFor();
    await shot("costing-dashboard.png");
    await page.getByRole("link", { name: "Open financial reports" }).click();
    await page.locator("#report").waitFor();
    const card = (label) =>
      page.locator(".finance-kpi").filter({ hasText: label });
    assert.match(await card("Delivered sales revenue").innerText(), /1,000.00/);
    assert.match(await card("Cost of goods sold").innerText(), /120.00/);
    assert.match(
      await card("Gross profit").filter({ hasText: "880.00" }).innerText(),
      /880.00/,
    );
    assert.match(await card("Delivered receivables").innerText(), /500.00/);
    await shot("finance-dashboard.png");
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).click();
    const download = await downloaded;
    const csv = fs.readFileSync(await download.path(), "utf8");
    assert.ok(
      csv.includes("grossProfitCents,880") ||
        csv.includes('"grossProfitCents",880'),
    );
    assert.ok(csv.includes("FIN-BROWSER"));
    if (captures) {
      await download.saveAs(path.join(captures, "report.csv"));
      await page.pdf({
        path: path.join(captures, "report-print.pdf"),
        preferCSSPageSize: true,
        printBackground: true,
      });
    }
    await page.locator("#preset").selectOption("today");
    await page.locator("#group").selectOption("month");
    await page.getByRole("button", { name: "Run report" }).click();
    await page
      .getByText(/Monthly/)
      .first()
      .waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 2,
      ),
    );
    await shot("finance-mobile.png");
    await page.goto(origin + "/operations");
    await nav("Costing");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 2,
      ),
    );
    await shot("costing-mobile.png");
    const staffPage = await browser.newPage();
    await staffPage.goto(origin + "/operations");
    await staffPage.locator("[name=key]").fill(staff);
    await staffPage
      .getByRole("button", { name: "Sign in", exact: true })
      .click();
    await staffPage.getByText("Production staff", { exact: true }).waitFor();
    assert.equal(
      await staffPage
        .locator("#nav")
        .getByRole("button", { name: "Costing", exact: true })
        .count(),
      0,
    );
    await staffPage.goto(origin + "/finance.html");
    await staffPage
      .getByText("Finance permission required. Sign in to Operations.")
      .waitFor();
    assert.equal(await staffPage.locator("#report").isVisible(), false);
    assert.deepEqual(errors, []);
    console.log(
      "PASS: opening cost, job review, valued receipt, delivery margin, receivables, report date grouping, CSV download, print PDF, mobile layouts and staff restrictions.",
    );
  } finally {
    if (browser) await browser.close();
    child.kill("SIGTERM");
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
