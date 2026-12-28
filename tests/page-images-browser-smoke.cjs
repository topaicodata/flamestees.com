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
    const owner = await browser.newPage({
        viewport: { width: 1366, height: 900 },
      }),
      visitor = await browser.newPage({
        viewport: { width: 1366, height: 900 },
      }),
      errors = [];
    for (const p of [owner, visitor]) {
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("console", (m) => {
        if (
          m.type() === "error" &&
          /Content Security Policy|Refused to apply|Uncaught/.test(m.text())
        )
          errors.push(m.text());
      });
    }
    const shot = async (p, name) => {
      if (process.env.BROWSER_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.BROWSER_SCREENSHOT_DIR, { recursive: true });
        await p.screenshot({
          path: path.join(process.env.BROWSER_SCREENSHOT_DIR, name),
        });
      }
    };
    await owner.goto(origin + "/admin");
    await owner.locator("#adminKey").fill(key);
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await owner.getByRole("heading", { name: "Quick actions" }).waitFor();
    const module = async (label) => {
      await owner
        .locator("#cmsNav")
        .getByRole("button", { name: label, exact: true })
        .click();
      await owner
        .locator("#cmsTitle")
        .getByText(label, { exact: true })
        .waitFor();
    };
    // Upload actual WebP via the existing UI; test use of the uploaded asset in an inner page.
    await module("Media");
    await owner
      .locator("[name=image]")
      .setInputFiles(path.join(process.cwd(), "frontend/images/identity.webp"));
    await owner.locator("[name=imageName]").fill("Page image test");
    await owner
      .getByRole("button", { name: "Upload image", exact: true })
      .click();
    await owner.waitForFunction(() =>
      document
        .getElementById("cmsStatus")
        .textContent.includes("Image uploaded"),
    );
    const info = await owner.evaluate(
        async () => await (await fetch("/api/admin/cms")).json(),
      ),
      upload = info.media[0].path;
    assert.equal((await visitor.request.get(origin + upload)).status(), 404);
    for (const key of ["shop", "contact"]) {
      await visitor.goto(origin + "/" + key);
      await visitor.waitForFunction(
        () => document.querySelectorAll("[data-cms-photo-slot]").length === 2,
      );
      for (const slot of ["cover", "bottom"]) {
        const f = visitor.locator('[data-cms-photo-slot="' + slot + '"]');
        assert.ok(await f.isHidden());
        assert.equal(await f.locator("img").count(), 0);
      }
    }
    await module("Website Content");
    const dialog = owner.locator("#cmsEditor"),
      select = (k, v) => dialog.locator('[name="' + k + '"]').selectOption(v),
      fill = (k, v) => dialog.locator('[name="' + k + '"]').fill(v);
    const edit = async (key) => {
      const name = key[0].toUpperCase() + key.slice(1),
        card = owner
          .locator(".cms-content-grid .panel")
          .filter({ has: owner.getByRole("heading", { name, exact: true }) });
      await card
        .getByRole("button", { name: "Edit page", exact: true })
        .click();
    };
    const save = async () => {
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      try {
        await dialog.waitFor({ state: "hidden", timeout: 10000 });
      } catch (e) {
        throw Error(
          "Save failed: " +
            (await owner.locator("#cmsDialogError").innerText()),
        );
      }
      await owner.waitForFunction(() =>
        document
          .getElementById("cmsStatus")
          .textContent.includes("Saved successfully"),
      );
    };
    let index = 0;
    const replacement = [
      "/images/fitness.webp",
      "/images/tactical.webp",
      "/images/riding.webp",
      "/images/hero.webp",
    ];
    for (const [key, slots] of Object.entries(info.pageImageSlots)) {
      await edit(key);
      assert.equal(
        await dialog.locator('select[name^="photo-"]').count(),
        slots.length,
      );
      const expected = {};
      if (info.state.site.pages[key].image) {
        const hero = info.state.site.pages[key].image;
        assert.equal(await dialog.locator("[name=image]").inputValue(), hero);
        await select("image", "/images/identity.webp");
        await fill("imageAlt", "Updated " + key + " hero");
      }
      for (const slot of slots) {
        const chosen =
          key === "about" && slot.key === "workshop"
            ? upload
            : replacement[index++ % replacement.length];
        const alt = "Sample " + key + " " + slot.key;
        await select("photo-" + slot.key, chosen);
        await fill("alt-" + slot.key, alt);
        expected[slot.key] = { chosen, alt };
      }
      if (key === "beyond") await shot(owner, "beyond-editor.png");
      await save();
      await visitor.goto(origin + "/" + key);
      for (const slot of slots) {
        const e = expected[slot.key],
          selector = slot.optional
            ? '[data-cms-photo-slot="' + slot.key + '"] img'
            : 'img[data-cms-image="' + slot.key + '"]';
        const img = visitor.locator(selector);
        await img.waitFor({ state: "attached" });
        await visitor.waitForFunction(
          ({ selector, chosen, alt }) => {
            const img = document.querySelector(selector);
            return img?.getAttribute("src") === chosen && img.alt === alt;
          },
          { selector, chosen: e.chosen, alt: e.alt },
        );
        await img.evaluate(async (el) => {
          el.loading = "eager";
          await el.decode();
        });
        assert.ok(await img.evaluate((el) => el.naturalWidth > 0));
      }
      if (info.state.site.pages[key].image) {
        await visitor.waitForFunction((k) => {
          const i = document.querySelector(".subhero img");
          return (
            i?.getAttribute("src") === "/images/identity.webp" &&
            i.alt === "Updated " + k + " hero"
          );
        }, key);
      }
      if (key === "shop") {
        await visitor.locator("#catalogueGrid .product-card").first().waitFor();
        assert.equal(
          await visitor.locator("[data-cms-photo-slot]:not([hidden])").count(),
          2,
        );
        await shot(visitor, "shop-with-cover.png");
      }
      if (key === "contact") {
        await visitor.locator("#inquiryForm").waitFor();
        assert.equal(
          await visitor.locator("[data-cms-photo-slot]:not([hidden])").count(),
          2,
        );
        await visitor.setViewportSize({ width: 390, height: 844 });
        assert.ok(
          await visitor.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 2,
          ),
        );
        await shot(visitor, "contact-mobile.png");
      }
    }
    assert.equal((await visitor.request.get(origin + upload)).status(), 200);
    // Remove optional bottom image from Shop; keep cover. Clear both Contact slots.
    await edit("shop");
    await select("photo-bottom", "");
    await save();
    await visitor.goto(origin + "/shop");
    await visitor.locator('[data-cms-photo-slot="cover"] img').waitFor();
    assert.equal(
      await visitor.locator('[data-cms-photo-slot="bottom"] img').count(),
      0,
    );
    assert.ok(
      await visitor.locator('[data-cms-photo-slot="bottom"]').isHidden(),
    );
    await edit("contact");
    await select("photo-cover", "");
    await select("photo-bottom", "");
    await save();
    await visitor.goto(origin + "/contact");
    await visitor.locator("#inquiryForm").waitFor();
    await visitor.waitForFunction(async () => {
      const d = await (await fetch("/api/site")).json();
      return (
        d.pages.contact.images.cover.image === "" &&
        d.pages.contact.images.bottom.image === ""
      );
    });
    assert.equal(await visitor.locator("[data-cms-photo-slot] img").count(), 0);
    assert.ok(
      await visitor.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 2,
      ),
    );
    // Homepage still has its own original slots; no unexpected shared edit.
    await visitor.goto(origin + "/");
    assert.equal(
      await visitor.locator(".home-hero img").getAttribute("src"),
      info.state.site.homepage.image,
    );
    await owner.setViewportSize({ width: 390, height: 844 });
    await edit("stories");
    assert.ok(
      await owner.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 2,
      ),
    );
    await shot(owner, "mobile-editor.png");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    assert.deepEqual(errors, []);
    console.log(
      "PASS: all 19 new image slots and existing 3 cover controls; stored upload displayed on public page; optional Shop/Contact photos hidden by default, selected, displayed and cleared; existing catalogue, inquiry form, homepage, responsive layout and no page errors.",
    );
  } finally {
    if (browser) await browser.close();
    child.kill("SIGTERM");
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
