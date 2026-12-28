/* Optional isolated Playwright smoke test. No real MongoDB or user browser. */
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
  const shot = async (page, name) => {
    if (captures) {
      fs.mkdirSync(captures, { recursive: true });
      await page.screenshot({
        path: path.join(captures, name),
        fullPage: true,
      });
    }
  };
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
    await page.goto(origin + "/operations");
    await page.locator("[name=key]").fill(owner);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page
      .locator("#nav")
      .getByRole("button", { name: "Documents", exact: true })
      .click();
    await page.getByRole("link", { name: "Open document workspace" }).click();
    await page.locator("#centre").waitFor();
    await page.locator("#companyName").fill("B I S Nepal — Demo Company");
    await page.locator("#address").fill("Fictitious business address");
    await page.locator("#email").fill("demo@example.invalid");
    await page.locator("#phone").fill("+977 0000");
    await page.locator("#saveProfile").click();
    await page.getByText("Company profile saved.").waitFor();
    // Create a small, independent demo order so all document types are exercised.
    const fixture = await page.evaluate(async () => {
      const base = "/api/admin/operations",
        token = (await (await fetch("/api/admin/session")).json()).csrf;
      const act = async (a, b) => {
        const r = await fetch(base + "/actions/" + a, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": token,
          },
          body: JSON.stringify(b),
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        return d.id;
      };
      const c = await act("customer-create", {
        name: "Example customer",
        company: "Sample Shop",
        address: "Fictitious address",
        email: "sample@example.invalid",
      });
      const p = await act("product-create", {
        sku: "DOC-BROWSER",
        name: "Demo trail tee",
        size: "M",
        color: "Olive",
        price: "600",
      });
      const q = await act("quote-create", {
        customerId: c,
        salesType: "wholesale",
        source: "walk-in",
        dueDate: "2028-01-01",
        lines: [{ productId: p, quantity: 4, unitPrice: "600" }],
      });
      await act("order-confirm", { id: q });
      let state = await (await fetch(base + "/state")).json();
      let o = state.orders.find((o) => o.id === q);
      await act("stock-adjust", {
        stockId: state.stock.find((x) => x.productId === p).id,
        direction: "in",
        quantity: 4,
        reference: "DOC-DEMO-STOCK",
        notes: "Demo only",
      });
      await act("order-deliver", {
        id: q,
        reference: "SHIP-BROWSER",
        lines: [{ lineId: o.lines[0].id, quantity: 2 }],
      });
      const pay = await act("payment-create", {
        orderId: q,
        amount: "300",
        method: "cash",
        reference: "RECEIPT-BROWSER",
        date: "2028-01-01",
      });
      return { id: q, pay };
    });
    await page.goto(origin + "/documents.html?order=" + fixture.id);
    await page.locator("#options .option").first().waitFor();
    assert.equal(await page.locator("#options .option").count(), 5);
    await shot(page, "document-centre.png");
    const choices = [
      ["Quotation", "Quotation"],
      ["Sales order", "Sales order"],
      ["Invoice draft", "Invoice draft"],
      ["Delivery note", "Delivery note"],
      ["Payment receipt", "Payment receipt"],
    ];
    for (const [match, title] of choices) {
      await page
        .locator(".option")
        .filter({ hasText: match })
        .getByRole("link", { name: "Preview" })
        .click();
      await page.locator("#paper").waitFor();
      await page.locator("#print").waitFor();
      await page.getByRole("heading", { name: title, exact: true }).waitFor();
      assert.ok(
        await page
          .getByText("DEMO — SAMPLE DOCUMENT ONLY", { exact: true })
          .isVisible(),
      );
      assert.ok(
        await page
          .getByText("B I S Nepal — Demo Company", { exact: true })
          .isVisible(),
      );
      if (title === "Invoice draft")
        assert.ok(
          await page
            .getByText("DRAFT — NOT A TAX INVOICE", { exact: true })
            .isVisible(),
        );
      if (title === "Delivery note")
        assert.equal(
          await page.locator(".doc-table tbody .numeric").textContent(),
          "2",
        );
      if (title === "Payment receipt")
        assert.match(
          await page.locator(".total-row").first().innerText(),
          /Cash/,
        );
      await shot(page, title.toLowerCase().replaceAll(" ", "-") + ".png");
      if (captures && title === "Quotation")
        await page.pdf({
          path: path.join(captures, "quote-print.pdf"),
          preferCSSPageSize: true,
          printBackground: true,
        });
      await page.locator("#documentsHome").click();
      await page.locator("#options .option").first().waitFor();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 2,
      ),
      "Mobile document centre overflow",
    );
    await page
      .locator(".option")
      .filter({ hasText: "Quotation" })
      .getByRole("link", { name: "Preview" })
      .click();
    await page.locator("#paper").waitFor();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 2,
      ),
      "Mobile preview overflow",
    );
    await shot(page, "quote-mobile.png");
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
        .getByRole("button", { name: "Documents", exact: true })
        .count(),
      0,
    );
    await staffPage.goto(origin + "/documents.html");
    await staffPage
      .getByText("Document permission required. Return to Operations.")
      .waitFor();
    assert.equal(await staffPage.locator("#centre").isVisible(), false);
    assert.deepEqual(errors, []);
    console.log(
      "PASS: owner document navigation, company profile, five print previews, dispatch quantity, draft and demo markings, printable A4 output, mobile width, production-role rejection.",
    );
  } finally {
    if (browser) await browser.close();
    child.kill("SIGTERM");
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
