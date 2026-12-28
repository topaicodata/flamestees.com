/* Optional Playwright browser regression for the local storefront. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const assert = require("node:assert/strict");
const { createServer } = require("node:net");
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
const capture = async (page, name) => {
  if (process.env.BROWSER_SCREENSHOT_DIR) {
    fs.mkdirSync(process.env.BROWSER_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(process.env.BROWSER_SCREENSHOT_DIR, name),
    });
  }
};
(async () => {
  const port = await freePort(),
    origin = "http://127.0.0.1:" + port;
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
      ADMIN_KEY: randomBytes(24).toString("hex"),
      STAFF_KEY: randomBytes(24).toString("hex"),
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
    assert.ok(ready, "Local server started");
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
    });
    const errors = [],
      failed = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => {
      if (r.status() >= 400 && r.url().startsWith(origin))
        failed.push(r.status() + " " + r.url());
    });
    page.on("console", (m) => {
      if (
        m.type() === "error" &&
        /Content Security Policy|Refused to apply|Uncaught/.test(m.text())
      )
        errors.push(m.text());
    });
    const go = async (route) => {
      assert.equal((await page.goto(origin + route)).status(), 200);
      await page.locator("main").waitFor();
    };
    const widthOk = async () =>
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 2,
        ),
        "Horizontal overflow: " + page.url(),
      );
    const imagesOk = async () => {
      const broken = await page.locator("img").evaluateAll(async (images) => {
        for (const img of images) {
          img.loading = "eager";
          try {
            await img.decode();
          } catch {}
        }
        return images.filter((img) => !img.naturalWidth).map((img) => img.src);
      });
      assert.deepEqual(broken, [], "Broken images");
    };
    await go("/");
    await page.locator("#featuredProducts .product-card").first().waitFor();
    await imagesOk();
    await widthOk();
    await capture(page, "home-desktop.png");
    assert.match(
      await page.locator(".home-hero img").getAttribute("src"),
      /legacy-theme\/joggingflip/,
    );
    await go("/shop");
    await page.locator("#catalogueGrid .product-card").first().waitFor();
    await imagesOk();
    await capture(page, "shop-desktop.png");
    await page.locator("#productSearch").fill("ladies sports jacket");
    assert.equal(await page.locator("#catalogueGrid .product-card").count(), 1);
    await page.locator("#catalogueGrid .product-image").click();
    await page.locator(".detail-main").waitFor();
    const old = await page.locator(".detail-main").getAttribute("src");
    await page.getByRole("button", { name: "View image 2" }).click();
    assert.notEqual(
      await page.locator(".detail-main").getAttribute("src"),
      old,
    );
    await page.locator("#size").selectOption("M");
    await page.locator("#quantity").fill("2");
    await page.getByRole("button", { name: "Add to inquiry bag" }).click();
    assert.equal(await page.locator("#bagCount").textContent(), "2");
    await page.locator("#bagButton").click();
    await page.getByRole("button", { name: "Increase quantity" }).click();
    assert.equal(await page.locator("#bagCount").textContent(), "3");
    await capture(page, "inquiry-bag.png");
    await page.getByRole("link", { name: "Send an inquiry" }).click();
    await page
      .locator("#includedItems")
      .getByText(/Ladies sports jacket/)
      .waitFor();
    assert.equal(await page.locator("#sendInquiry").isDisabled(), true);
    for (const route of [
      "/beyond",
      "/identity",
      "/stories",
      "/about",
      "/privacy",
    ]) {
      await go(route);
      await imagesOk();
      await widthOk();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await go("/");
    await page.locator("#featuredProducts .product-card").first().waitFor();
    await widthOk();
    await capture(page, "home-mobile.png");
    await page.locator("#menuButton").click();
    assert.equal(
      await page.locator("#menuButton").getAttribute("aria-expanded"),
      "true",
    );
    await page.locator("#siteNav").getByRole("link", { name: "Shop" }).click();
    await page.locator("#catalogueGrid .product-card").first().waitFor();
    await widthOk();
    await capture(page, "shop-mobile.png");
    for (const route of [
      "/contact",
      "/about",
      "/identity",
      "/product.html?id=001",
      "/admin",
    ]) {
      await go(route);
      if (route.includes("product"))
        await page.locator(".detail-main").waitFor();
      await widthOk();
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(failed, []);
    console.log(
      "PASS: original hero, desktop/mobile pages and navigation, catalogue search, product gallery, inquiry bag quantity and contact handoff, read-only inquiry guard, image loading, no page errors or horizontal overflow.",
    );
  } finally {
    if (browser) await browser.close();
    child.kill("SIGTERM");
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
