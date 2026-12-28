/* Optional isolated Playwright smoke. Launches dummy-data server; never uses real MongoDB. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { createServer } = require("node:net");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const freePort = () =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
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
    const state = () =>
      page.evaluate(
        async () => await (await fetch("/api/admin/operations/state")).json(),
      );
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const dialog = page.locator("#editor"),
      input = (name) => dialog.locator('[name="' + name + '"]');
    const save = async () => {
      await dialog.locator("#saveButton").click();
      await dialog.waitFor({ state: "hidden" });
    };
    const purchaseRow = (number) =>
      page.locator("#content tr").filter({ hasText: number });
    await page.goto(origin + "/operations");
    await page.locator("[name=key]").fill(owner);
    await click("Sign in");
    await page
      .locator("#nav")
      .getByRole("button", { name: "Purchasing", exact: true })
      .click();
    const initial = await state(),
      supplier = initial.suppliers[0],
      raw = initial.stock.find((s) => s.kind === "raw"),
      finished = initial.stock.find((s) => s.kind === "finished"),
      job = initial.jobs.find((j) => j.manufacturing === "outsourced");
    async function create(category, quantity, unitPrice, target) {
      await click("New purchase");
      await input("category").selectOption(category);
      await input("supplierId").selectOption(supplier.id);
      if (category === "outsourced-service") {
        await input("jobId").selectOption(target.id);
        await input("description").fill("Stitching service");
        await input("unit").fill("pcs");
      } else await input("stockId").selectOption(target.id);
      await input("quantity").fill(quantity);
      await input("unitPrice").fill(unitPrice);
      await save();
      const p = (await state()).purchases.at(-1);
      await purchaseRow(p.number)
        .getByRole("button", { name: "Confirm", exact: true })
        .click();
      await save();
      await purchaseRow(p.number)
        .getByRole("button", { name: "Receive", exact: true })
        .waitFor();
      return p;
    }
    async function receive(p, qty, ref) {
      await purchaseRow(p.number)
        .getByRole("button", { name: "Receive", exact: true })
        .click();
      await input("reference").fill(ref);
      await input("line-" + p.lines[0].id).fill(qty);
      await save();
    }
    async function pay(p, amount, ref) {
      await purchaseRow(p.number)
        .getByRole("button", { name: "Pay", exact: true })
        .click();
      await input("amount").fill(amount);
      await input("method").selectOption("bank");
      await input("reference").fill(ref);
      await save();
    }
    const a = await create("raw-material", "2.5", "100", raw);
    await receive(a, "1.25", "BROWSER-RAW-A");
    await pay(a, "50", "BROWSER-RAW-P");
    await receive(a, "1.25", "BROWSER-RAW-B");
    const b = await create("finished-product", "5", "200", finished);
    await receive(b, "5", "BROWSER-FIN");
    const c = await create("outsourced-service", "5", "40", job);
    await receive(c, "5", "BROWSER-SVC");
    await pay(c, "200", "BROWSER-SVC-P");
    const view = await state();
    assert.equal(
      view.stock.find((s) => s.id === raw.id).quantity,
      raw.quantity + 2.5,
    );
    assert.equal(
      view.stock.find((s) => s.id === finished.id).quantity,
      finished.quantity + 5,
    );
    assert.equal(
      view.jobs.find((j) => j.id === job.id).recordedCostCents,
      20000,
    );
    assert.equal(view.summary.purchasing.supplierPaidCents, 25000);
    await shot("purchasing-dashboard.png");
    await purchaseRow(a.number)
      .getByRole("button", { name: "Details", exact: true })
      .click();
    await dialog.getByRole("link", { name: "Print purchase order" }).click();
    await page
      .getByRole("heading", { name: "Purchase order", exact: true })
      .waitFor();
    await shot("purchase-order.png");
    if (captures)
      await page.pdf({
        path: path.join(captures, "purchase-order.pdf"),
        preferCSSPageSize: true,
        printBackground: true,
      });
    await page.locator("#documentsHome").click();
    await page.locator("#purchaseOptions .option").first().waitFor();
    for (const [ref, title] of [
      ["BROWSER-RAW-A", "Goods received note"],
      ["BROWSER-RAW-P", "Supplier payment voucher"],
    ]) {
      await page
        .locator("#purchaseOptions .option")
        .filter({ hasText: ref })
        .getByRole("link", { name: "Preview" })
        .click();
      await page.getByRole("heading", { name: title, exact: true }).waitFor();
      if (title === "Goods received note")
        assert.match(
          await page.locator(".doc-table tbody").innerText(),
          /1.25 m/,
        );
      else
        assert.match(
          await page.locator(".total-row").nth(1).innerText(),
          /50.00/,
        );
      await shot(title.toLowerCase().replaceAll(" ", "-") + ".png");
      await page.locator("#documentsHome").click();
      await page.locator("#purchaseOptions .option").first().waitFor();
    }
    await page.locator("#purchase").selectOption(c.id);
    await page
      .locator("#purchaseOptions .option")
      .filter({ hasText: "BROWSER-SVC" })
      .first()
      .getByRole("link", { name: "Preview" })
      .click();
    await page
      .getByRole("heading", { name: "Service acceptance note", exact: true })
      .waitFor();
    await shot("service-acceptance-note.png");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 2,
      ),
    );
    await shot("purchase-mobile-print.png");
    await page.goto(origin + "/operations");
    await page
      .locator("#nav")
      .getByRole("button", { name: "Purchasing", exact: true })
      .click();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 2,
      ),
    );
    await shot("purchase-mobile.png");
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
        .getByRole("button", { name: "Purchasing", exact: true })
        .count(),
      0,
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS: all three purchase categories, partial receipts, supplier payments, stock and job cost, four print layouts, A4 PDF, mobile overflow, staff restriction.",
    );
  } finally {
    if (browser) await browser.close();
    child.kill("SIGTERM");
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
