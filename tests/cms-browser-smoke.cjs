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
(async () => {
  const origin = "http://127.0.0.1:" + (await freePort()),
    key = randomBytes(32).toString("hex");
  const child = spawn(process.execPath, ["app.js"], {
    env: {
      ...process.env,
      PORT: new URL(origin).port,
      NODE_ENV: "development",
      APP_MODE: "demo",
      OPERATIONS_DEMO: "1",
      HOSTED_DEMO: "0",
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
        viewport: { width: 1440, height: 900 },
      }),
      visitor = await browser.newPage({
        viewport: { width: 1366, height: 900 },
      }),
      errors = [];
    for (const p of [page, visitor]) {
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("console", (m) => {
        if (
          m.type() === "error" &&
          /Content Security Policy|Refused to apply|Uncaught/.test(m.text())
        )
          errors.push(m.text());
      });
    }
    const shot = async (name) => {
      if (process.env.BROWSER_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.BROWSER_SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({
          path: path.join(process.env.BROWSER_SCREENSHOT_DIR, name),
          fullPage: false,
        });
      }
    };
    const click = (label) =>
      page.getByRole("button", { name: label, exact: true }).click();
    const module = async (label) => {
      await page
        .locator("#cmsNav")
        .getByRole("button", { name: label, exact: true })
        .click();
      await page
        .locator("#cmsTitle")
        .getByText(label, { exact: true })
        .waitFor();
    };
    const dialog = page.locator("#cmsEditor"),
      el = (name) => dialog.locator('[name="' + name + '"]'),
      fill = (name, val) => el(name).fill(val),
      select = (name, val) => el(name).selectOption(val),
      check = (name) => el(name).check();
    const save = async () => {
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      try {
        await dialog.waitFor({ state: "hidden", timeout: 10000 });
      } catch (e) {
        throw Error(
          "Save failed: " + (await page.locator("#cmsDialogError").innerText()),
        );
      }
      await page.waitForFunction(() =>
        document
          .getElementById("cmsStatus")
          .textContent.includes("Saved successfully"),
      );
    };
    await page.goto(origin + "/admin");
    await page.locator("#adminKey").fill("invalid");
    await click("Sign in");
    await page.waitForFunction(
      () => document.getElementById("adminStatus").className === "error",
    );
    await page.locator("#adminKey").fill(key);
    await click("Sign in");
    await page.getByRole("heading", { name: "Quick actions" }).waitFor();
    assert.equal(await page.locator("#cmsNav button").count(), 9);
    assert.ok((await page.locator(".cms-kpis").innerText()).includes("8"));
    await shot("dashboard.png");
    await module("Categories");
    await click("New category");
    await fill("id", "demo-hiking");
    await fill("name", "Demo Hiking");
    await save();
    await page.getByRole("heading", { name: "Demo Hiking" }).waitFor();
    await module("Media");
    await page
      .locator("[name=image]")
      .setInputFiles(path.join(process.cwd(), "frontend/images/identity.webp"));
    await page.locator("[name=imageName]").fill("Demo photo");
    await click("Upload image");
    await page.waitForFunction(() =>
      document
        .getElementById("cmsStatus")
        .textContent.includes("Image uploaded"),
    );
    const media = await page.evaluate(
      async () => (await (await fetch("/api/admin/cms")).json()).media[0],
    );
    assert.ok(media.width > 0);
    assert.equal(
      (await visitor.request.get(origin + media.path)).status(),
      404,
    );
    await module("Products");
    await click("New product");
    await fill("id", "cms-browser-jacket");
    await fill("name", "CMS Browser Jacket");
    await select("category", "demo-hiking");
    await select("status", "available");
    await fill("price", "2999");
    await fill("sizes", "S, M");
    await fill("colors", "Orange, Black");
    await fill("description", "Fictitious sample for the CMS smoke test.");
    await select("image0", media.path);
    await check("featured");
    await save();
    assert.equal(
      (
        await visitor.request.get(origin + "/api/products/cms-browser-jacket")
      ).status(),
      404,
    );
    const card = page
      .locator(".cms-card")
      .filter({ hasText: "CMS Browser Jacket" });
    await card.waitFor();
    await card.getByRole("button", { name: "Edit", exact: true }).click();
    await check("published");
    await save();
    await visitor.goto(origin + "/shop");
    await visitor
      .locator("#categoryFilter option[value=demo-hiking]")
      .waitFor({ state: "attached" });
    await visitor.locator("#categoryFilter").selectOption("demo-hiking");
    assert.equal(
      await visitor.locator("#catalogueGrid .product-card").count(),
      1,
    );
    await visitor
      .getByRole("link", { name: "CMS Browser Jacket" })
      .first()
      .click();
    await visitor.locator(".detail-main").waitFor();
    assert.match(await visitor.locator("main").innerText(), /Orange, Black/);
    await visitor.locator(".detail-main").evaluate((img) => img.decode());
    assert.equal(
      (await visitor.request.get(origin + media.path)).status(),
      200,
    );
    await shot("products.png");
    await card.getByRole("button", { name: "Edit", exact: true }).click();
    await dialog.locator("[name=published]").uncheck();
    await save();
    assert.equal(
      (
        await visitor.request.get(origin + "/api/products/cms-browser-jacket")
      ).status(),
      404,
    );
    assert.equal(
      (await visitor.request.get(origin + media.path)).status(),
      404,
    );
    await module("Website Content");
    await click("Edit homepage");
    await fill("title", "Explore with B I S");
    await select("image", media.path);
    await save();
    await visitor.goto(origin + "/");
    await visitor
      .getByRole("heading", { name: "Explore with B I S" })
      .waitFor();
    assert.equal(
      await visitor.locator(".home-hero img").getAttribute("src"),
      media.path,
    );
    const about = page
      .locator(".cms-content-grid .panel")
      .filter({
        has: page.getByRole("heading", { name: "About", exact: true }),
      });
    await about.getByRole("button", { name: "Edit page" }).click();
    await fill("title", "About the demo");
    await save();
    await visitor.goto(origin + "/about");
    await visitor.getByRole("heading", { name: "About the demo" }).waitFor();
    const contact = page
      .locator(".cms-content-grid .panel")
      .filter({
        has: page.getByRole("heading", { name: "Contact", exact: true }),
      });
    await contact.getByRole("button", { name: "Edit page" }).click();
    await fill("description", "Tell us your idea.");
    await save();
    await visitor.goto(origin + "/contact");
    await visitor.getByText("Tell us your idea.", { exact: true }).waitFor();
    await visitor
      .getByText(
        "This form creates an inquiry, not an order, payment, reservation or travel booking.",
        { exact: true },
      )
      .waitFor();
    await module("Stories");
    await click("New story");
    await fill("id", "demo-trail-story");
    await fill("title", "Demo trail story");
    await fill("excerpt", "A sample story");
    await fill("body", "This is fictitious story content.");
    await fill("imageAlt", "Sample outdoor scene");
    await select("image", "/images/identity.webp");
    await check("published");
    await save();
    await visitor.goto(origin + "/stories");
    await visitor.getByRole("heading", { name: "Demo trail story" }).waitFor();
    await visitor.getByText("Read story", { exact: true }).click();
    await visitor
      .getByText("This is fictitious story content.", { exact: true })
      .waitFor();
    await module("Promotions");
    await click("Edit announcement");
    await check("enabled");
    await fill("text", "Sample announcement");
    await save();
    await visitor.goto(origin + "/");
    await visitor.getByText("Sample announcement", { exact: true }).waitFor();
    await module("Settings");
    await click("Edit settings");
    await fill("displayName", "Demo B I S");
    await fill("email", "demo@example.invalid");
    await fill("instagram", "https://www.instagram.com/bis.np/");
    await save();
    await visitor.goto(origin + "/");
    await visitor.getByText("© Demo B I S").waitFor();
    assert.equal(
      await visitor
        .getByRole("link", { name: "Instagram" })
        .getAttribute("href"),
      "https://www.instagram.com/bis.np/",
    );
    await module("Inquiries");
    await page
      .getByText(/Live inquiries are unavailable in the local demo/)
      .waitFor();
    await module("Dashboard");
    await page.getByRole("heading", { name: "Quick actions" }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 2,
      ),
      "Mobile dashboard overflow",
    );
    await shot("mobile.png");
    for (const label of [
      "Products",
      "Categories",
      "Media",
      "Website Content",
      "Stories",
      "Promotions",
      "Settings",
    ]) {
      await module(label);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 2,
        ),
        "Mobile overflow: " + label,
      );
    }
    await page.getByRole("link", { name: "Operations", exact: true }).click();
    await page.locator("#application").waitFor({ state: "visible" });
    await page.goto(origin + "/admin");
    await page.getByRole("heading", { name: "Quick actions" }).waitFor();
    await click("Sign out");
    await page.locator("#adminGate").waitFor();
    assert.equal(
      (await page.request.get(origin + "/api/admin/cms")).status(),
      401,
    );
    assert.deepEqual(errors, []);
    console.log(
      "PASS: shared owner login, CMS navigation, mobile layout, category, upload, product draft/publish/unpublish, public filtering, homepage and page content, stories, promotions, settings, Operations link and session logout.",
    );
  } finally {
    if (browser) await browser.close();
    child.kill("SIGTERM");
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
