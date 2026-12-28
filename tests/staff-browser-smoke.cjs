const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { createServer } = require("node:net");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const freePort = () =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
const secret = () => randomBytes(24).toString("hex");
(async () => {
  const port = await freePort(),
    origin = "http://127.0.0.1:" + port,
    key = secret();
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
      ADMIN_KEY: key,
      STAFF_KEY: "",
      SESSION_SECRET: randomBytes(32).toString("hex"),
      HIMALAYATRAIL_URL: "",
    },
    stdio: "ignore",
  });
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
    const errors = [],
      make = async () => {
        const p = await browser.newPage({
          viewport: { width: 1366, height: 900 },
        });
        p.on("pageerror", (e) => errors.push(e.message));
        return p;
      };
    const shot = async (p, name) => {
      if (process.env.BROWSER_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.BROWSER_SCREENSHOT_DIR, { recursive: true });
        await p.screenshot({
          path: path.join(process.env.BROWSER_SCREENSHOT_DIR, name),
          fullPage: true,
        });
      }
    };
    const owner = await make(),
      nav = (p, label) =>
        p
          .locator("#nav")
          .getByRole("button", { name: label, exact: true })
          .click(),
      click = (p, label) =>
        p.getByRole("button", { name: label, exact: true }).click();
    const dialog = owner.locator("#editor"),
      fill = (name, value) =>
        dialog.locator('[name="' + name + '"]').fill(value);
    const save = async () => {
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      try {
        await dialog.waitFor({ state: "hidden", timeout: 7000 });
      } catch (e) {
        throw Error(await owner.locator("#dialogError").innerText());
      }
      await owner.waitForFunction(() =>
        document.getElementById("status").textContent.includes("saved"),
      );
    };
    await owner.goto(origin + "/operations");
    await owner.locator("#loginForm [name=key]").fill(key);
    await click(owner, "Sign in");
    await nav(owner, "Staff");
    await owner
      .getByRole("heading", { name: "Staff administration" })
      .waitFor();
    await owner.getByRole("button", { name: "New staff" }).waitFor();
    const roles = {
      sales: ["Dashboard", "Customers", "Products", "Orders", "Documents"],
      production: ["Dashboard", "Production", "Inventory"],
      inventory: [
        "Dashboard",
        "Inventory",
        "Purchasing",
        "Suppliers",
        "Documents",
      ],
      finance: ["Dashboard", "Purchasing", "Costing", "Finance", "Documents"],
    };
    const pages = {},
      passwords = {};
    for (const role of Object.keys(roles)) {
      const temp = secret();
      await click(owner, "New staff");
      await fill("username", role + "-sample");
      await fill("name", role + " sample");
      await dialog.locator("[name=role]").selectOption(role);
      await fill("password", temp);
      await fill("confirm", temp);
      await save();
      await owner.getByText(role + "-sample", { exact: true }).waitFor();
      const p = await make();
      pages[role] = p;
      await p.goto(origin + "/operations");
      await p.locator("#loginForm [name=username]").fill(role + "-sample");
      await p.locator("#loginForm [name=key]").fill(temp);
      await click(p, "Sign in");
      await p.locator("#passwordGate").waitFor();
      assert.equal(await p.locator("#application").isVisible(), false);
      if (role === "sales") await shot(p, "first-login.png");
      const password = secret();
      passwords[role] = password;
      await p.locator("#passwordForm [name=currentPassword]").fill(temp);
      await p.locator("#passwordForm [name=newPassword]").fill(password);
      await p.locator("#passwordForm [name=confirmPassword]").fill(password);
      await p.locator("#passwordForm button[type=submit]").click();
      await p.locator("#nav button").last().waitFor();
      assert.deepEqual(
        await p.locator("#nav button").allTextContents(),
        roles[role],
      );
      for (const module of roles[role]) {
        await nav(p, module);
        await p.locator("#content .panel").first().waitFor();
      }
      assert.equal(
        await p
          .locator("#nav")
          .getByRole("button", { name: "Staff", exact: true })
          .count(),
        0,
      );
      if (role === "sales") {
        await nav(p, "Products");
        assert.equal(
          await p.getByRole("button", { name: "New SKU", exact: true }).count(),
          0,
        );
        await p.goto(origin + "/documents.html");
        await p.locator("#salesDocuments").waitFor();
        assert.equal(await p.locator("#purchaseDocuments").isVisible(), false);
        assert.equal(await p.locator("#profilePanel").isVisible(), false);
      }
      if (role === "inventory") {
        await nav(p, "Purchasing");
        await p
          .getByRole("button", { name: "New purchase", exact: true })
          .waitFor();
        await p.goto(origin + "/documents.html");
        await p.locator("#purchaseDocuments").waitFor();
        assert.equal(await p.locator("#salesDocuments").isVisible(), false);
      }
      if (role === "finance") {
        await nav(p, "Purchasing");
        assert.equal(
          await p
            .getByRole("button", { name: "New purchase", exact: true })
            .count(),
          0,
        );
        await nav(p, "Costing");
        assert.equal(
          await p
            .getByRole("button", { name: "Set opening cost", exact: true })
            .count(),
          0,
        );
        await p.goto(origin + "/finance.html");
        await p.locator("#report").waitFor();
      }
    }
    await owner.locator("#refresh").click();
    await owner.getByText("Changed", { exact: true }).first().waitFor();
    await shot(owner, "staff-desktop.png");
    await owner.setViewportSize({ width: 390, height: 844 });
    await shot(owner, "staff-mobile.png");
    assert.ok(
      await owner.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 2,
      ),
      "Owner staff module overflows mobile",
    );
    const row = owner.locator("tr").filter({ hasText: "sales-sample" });
    await row.getByRole("button", { name: "Edit", exact: true }).click();
    await dialog.locator("[name=active]").selectOption("false");
    await save();
    await row.getByText("Inactive", { exact: true }).waitFor();
    const sales = pages.sales;
    await sales.goto(origin + "/operations");
    await sales.locator("#loginGate").waitFor();
    assert.equal(await sales.locator("#application").isVisible(), false);
    await owner.setViewportSize({ width: 1366, height: 900 });
    const prod = owner.locator("tr").filter({ hasText: "production-sample" });
    await prod
      .getByRole("button", { name: "Reset password", exact: true })
      .click();
    const newTemp = secret();
    await fill("password", newTemp);
    await fill("confirm", newTemp);
    await save();
    await prod.getByText("Temporary", { exact: true }).waitFor();
    const production = pages.production;
    await production.goto(origin + "/operations");
    await production.locator("#loginGate").waitFor();
    await production
      .locator("#loginForm [name=username]")
      .fill("production-sample");
    await production.locator("#loginForm [name=key]").fill(newTemp);
    await click(production, "Sign in");
    await production.locator("#passwordGate").waitFor();
    assert.deepEqual(errors, []);
    console.log(
      "PASS: owner staff creation/edit/reset, required password change, four role dashboards, scoped documents, finance costing read-only, mobile layout, disabled and reset session revocation.",
    );
  } finally {
    if (browser) await browser.close();
    child.kill("SIGTERM");
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
