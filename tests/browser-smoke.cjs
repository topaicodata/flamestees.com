const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { createServer } = require("node:net");
const freePort = () =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
const screenshot = async (page, name, fullPage = false) => {
  if (process.env.BROWSER_SCREENSHOT_DIR) {
    fs.mkdirSync(process.env.BROWSER_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(process.env.BROWSER_SCREENSHOT_DIR, name),
      fullPage,
    });
  }
};
(async () => {
  const port = await freePort(),
    origin = "http://127.0.0.1:" + port,
    key = randomBytes(24).toString("hex"),
    staff = randomBytes(24).toString("hex");
  const child = spawn(process.execPath, ["app.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: "development",
      APP_MODE: "demo",
      OPERATIONS_DEMO: "1",
      MONGO_URI: "",
      PUBLIC_ORIGIN: origin,
      TRUST_PROXY: "0",
      ADMIN_KEY: key,
      STAFF_KEY: staff,
      SESSION_SECRET: randomBytes(32).toString("hex"),
      HIMALAYATRAIL_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (d) => (logs += d));
  child.stderr.on("data", (d) => (logs += d));
  let browser;
  try {
    for (let i = 0; i < 80; i++) {
      try {
        if ((await fetch(origin + "/api/health")).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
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
    });
    const errors = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error("PAGE ERROR", e.message);
    });
    page.on("response", (r) => {
      if (r.status() >= 400) console.error("HTTP", r.status(), r.url());
    });
    page.on("console", (msg) => {
      if (
        msg.type() === "error" &&
        /Content Security Policy|Refused to apply|Uncaught/.test(msg.text())
      )
        errors.push(msg.text());
    });
    const dialog = page.locator("dialog");
    const click = async (label) =>
      page.getByRole("button", { name: label, exact: true }).click();
    const nav = async (label) =>
      page
        .locator("#nav")
        .getByRole("button", { name: label, exact: true })
        .click();
    const option = async (name, match) => {
      const select = dialog.locator('[name="' + name + '"]');
      const v = await select
        .locator("option")
        .evaluateAll(
          (els, match) => els.find((x) => x.textContent.includes(match))?.value,
          match,
        );
      assert.ok(v, name + ": " + match);
      await select.selectOption(v);
    };
    const fill = async (name, value) =>
      dialog.locator('[name="' + name + '"]').fill(value);
    const submit = async (label = "Save") => {
      await dialog.getByRole("button", { name: label, exact: true }).click();
      try {
        await dialog.waitFor({ state: "hidden", timeout: 8000 });
      } catch (e) {
        throw new Error(
          "Dialog error: " + (await page.locator("#dialogError").innerText()),
        );
      }
      await page.waitForFunction(() =>
        document.getElementById("status").textContent.includes("Saved"),
      );
      await page.waitForFunction(
        () => !document.getElementById("saveButton").disabled,
      );
    };
    await page.goto(origin + "/operations");
    await page.locator("#loginForm [name=key]").fill(key);
    await click("Sign in");
    try {
      await page
        .locator("#application")
        .waitFor({ state: "visible", timeout: 5000 });
    } catch (e) {
      console.error(
        "LOGIN MESSAGE",
        await page.locator("#loginMessage").innerText(),
        "ERRORS",
        errors,
        "APP LOG",
        logs,
      );
      await screenshot(page, "error.png");
      throw e;
    }
    await page.getByRole("heading", { name: "Production overview" }).waitFor();
    await page.getByText("Active orders", { exact: true }).waitFor();
    await screenshot(page, "dashboard.png");
    for (const name of [
      "Customers",
      "Products",
      "Orders",
      "Production",
      "Inventory",
      "Suppliers",
      "Finance",
      "Reports",
    ]) {
      await nav(name);
      await page.locator("#content .panel").first().waitFor();
      assert.ok(await page.locator("#content").innerText());
    }
    await nav("Customers");
    await click("New customer");
    await fill("name", "Browser smoke customer");
    await fill("email", "browser@example.invalid");
    await submit();
    await page.getByText("Browser smoke customer", { exact: true }).waitFor();
    await nav("Orders");
    await click("New quotation");
    await option("customerId", "Browser smoke customer");
    await option("productId", "DEMO-TEE-M");
    await fill("quantity", "2");
    await fill("unitPrice", "100");
    await option("salesType", "Bulk made-to-order");
    await submit();
    const orderRow = page
      .locator("tr")
      .filter({ hasText: "Browser smoke customer" });
    await orderRow
      .getByRole("button", { name: "Confirm", exact: true })
      .click();
    await submit("Confirm");
    await orderRow.getByText("Confirmed", { exact: true }).waitFor();
    const orderNumber = (
      await orderRow.locator("td").first().innerText()
    ).split("\n")[0];
    await nav("Production");
    await click("New job");
    await option("productId", "DEMO-TEE-M");
    await dialog
      .getByRole("spinbutton", { name: "Production quantity" })
      .fill("2");
    await option("manufacturing", "Outsourced");
    await option("supplierId", "Sample Garment Workshop");
    await dialog
      .locator(".allocation-row")
      .filter({ hasText: "Browser smoke customer" })
      .locator("input")
      .fill("2");
    await fill("assignee", "Browser smoke team");
    await submit();
    const jr = page
      .locator("tr")
      .filter({ hasText: "DEMO-TEE-M" })
      .filter({ hasText: "Outsourced" })
      .first();
    await jr
      .getByRole("button", { name: "Start Outsourced", exact: true })
      .click();
    await submit("Confirm");
    await jr
      .getByRole("button", { name: "Start Quality control", exact: true })
      .click();
    await submit("Confirm");
    await jr.getByRole("button", { name: "Record QC", exact: true }).click();
    await submit();
    await jr
      .getByRole("button", { name: "Complete & receive", exact: true })
      .click();
    await submit("Confirm");
    await jr.getByText("Completed", { exact: true }).waitFor();
    await nav("Orders");
    await orderRow
      .getByRole("button", { name: "Deliver", exact: true })
      .click();
    await fill("reference", "BROWSER-SHIP");
    await fill("quantity", "2");
    await submit("Record delivery");
    await orderRow.getByText("Delivered", { exact: true }).waitFor();
    await orderRow
      .getByRole("button", { name: "Payment", exact: true })
      .click();
    await fill("amount", "200");
    await fill("reference", "BROWSER-PAY");
    await submit();
    const savedOrder = await page.evaluate(
      async (number) =>
        (await (await fetch("/api/admin/operations/state")).json()).orders.find(
          (o) => o.number === number,
        ),
      orderNumber,
    );
    assert.equal(savedOrder.outstandingCents, 0);
    await nav("Dashboard");
    await page.setViewportSize({ width: 390, height: 844 });
    await screenshot(page, "mobile.png", true);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 2,
      ),
      "mobile page overflow",
    );
    const staffPage = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    staffPage.on("pageerror", (e) => errors.push(e.message));
    await staffPage.goto(origin + "/operations");
    await staffPage.locator("#loginForm [name=key]").fill(staff);
    await staffPage
      .getByRole("button", { name: "Sign in", exact: true })
      .click();
    await staffPage.getByText("Production staff", { exact: true }).waitFor();
    assert.equal(
      await staffPage
        .locator("#nav")
        .getByRole("button", { name: "Finance", exact: true })
        .count(),
      0,
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS: desktop/mobile dashboard, all owner modules, customer -> quote -> confirmed order -> outsourced production -> QC -> receipt -> delivery -> payment; staff UI restrictions.",
      orderNumber,
    );
  } finally {
    if (browser) await browser.close();
    child.kill("SIGTERM");
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
