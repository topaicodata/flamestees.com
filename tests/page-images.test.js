import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import {
  DEFAULT_SITE,
  PAGE_IMAGE_SLOTS,
  defaultState,
  withPageImageDefaults,
} from "../cms/defaults.js";
import { memoryCmsRepository } from "../cms/repository.js";
import { validatePage, siteReferences } from "../cms/validation.js";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/PKcAAAAASUVORK5CYII=",
  "base64",
);

test("page image defaults preserve existing CMS content and intentional empty optional slots", () => {
  const legacy = defaultState();
  for (const p of Object.values(legacy.site.pages)) delete p.images;
  legacy.site.pages.beyond.title = "Owner edited title";
  legacy.site.pages.beyond.image = "/images/riding.webp";
  legacy.site.pages.shop.images = {
    cover: { image: "", imageAlt: "" },
    bottom: { image: "/images/identity.webp", imageAlt: "Owner bottom" },
  };
  legacy.site.homepage.featureTitle = "Owner feature";
  legacy.site.settings.displayName = "Owner brand";
  legacy.site.stories.push({
    id: "prior-story",
    title: "Existing story",
    published: true,
    image: "/images/hero.webp",
  });
  const upgraded = withPageImageDefaults(legacy);
  assert.equal(
    legacy.site.pages.about.images,
    undefined,
    "Read-time compatibility must not mutate old record",
  );
  assert.equal(upgraded.site.pages.beyond.title, "Owner edited title");
  assert.equal(upgraded.site.pages.beyond.image, "/images/riding.webp");
  assert.equal(upgraded.site.homepage.featureTitle, "Owner feature");
  assert.equal(upgraded.site.settings.displayName, "Owner brand");
  assert.deepEqual(upgraded.site.stories, legacy.site.stories);
  assert.deepEqual(
    upgraded.site.pages.shop.images,
    legacy.site.pages.shop.images,
  );
  assert.equal(
    upgraded.site.pages.about.images.workshop.image,
    "/images/legacy-theme/Garment.webp",
  );
  assert.equal(
    upgraded.site.pages.identity.images.fitness.image,
    "/images/fitness.webp",
  );
  assert.equal(
    upgraded.site.pages.stories.images["high-trails"].image,
    "/images/hero.webp",
  );
  assert.equal(Object.values(PAGE_IMAGE_SLOTS).flat().length, 19);
  assert.equal(upgraded.site.pages.contact.images.cover.image, "");
});

test("page image validation preserves previous choices, checks named slots, and disallows unsafe references", async () => {
  const repo = memoryCmsRepository();
  const page = defaultState().site.pages.about;
  const alt = {
    image: "/images/identity.webp",
    imageAlt: "Replacement photograph",
  };
  const updated = await validatePage(
    "about",
    { ...page, images: { workshop: alt } },
    repo,
  );
  assert.deepEqual(updated.images.workshop, alt);
  assert.deepEqual(updated.images.beyond, page.images.beyond);
  await repo.mutate(0, (s) => (s.site.pages.about = updated));
  const oldClient = await validatePage(
    "about",
    { title: "Updated legacy heading", description: page.description },
    repo,
  );
  assert.deepEqual(oldClient.images.workshop, alt);
  assert.equal(oldClient.title, "Updated legacy heading");
  await assert.rejects(
    validatePage("about", { ...page, images: { unknown: alt } }, repo),
    { status: 400 },
  );
  await assert.rejects(
    validatePage(
      "about",
      {
        ...page,
        images: {
          workshop: {
            image: "https://evil.invalid/x.png",
            imageAlt: "External",
          },
        },
      },
      repo,
    ),
    { status: 400 },
  );
  await assert.rejects(
    validatePage(
      "about",
      {
        ...page,
        images: { workshop: { image: "/images/identity.webp", imageAlt: "" } },
      },
      repo,
    ),
    { status: 400 },
  );
  await assert.rejects(
    validatePage(
      "about",
      { ...page, images: { workshop: { image: "", imageAlt: "" } } },
      repo,
    ),
    { status: 400 },
  );
  await assert.rejects(validatePage("about", { ...page, images: [] }, repo), {
    status: 400,
  });
  const shop = defaultState().site.pages.shop;
  const chosen = await validatePage(
    "shop",
    {
      ...shop,
      images: { cover: alt, bottom: { image: "", imageAlt: "ignored" } },
    },
    repo,
  );
  assert.deepEqual(chosen.images.cover, alt);
  assert.deepEqual(chosen.images.bottom, { image: "", imageAlt: "" });
  await assert.rejects(
    validatePage(
      "shop",
      {
        ...shop,
        images: { cover: { image: "/images/hero.webp", imageAlt: "" } },
      },
      repo,
    ),
    { status: 400 },
  );
  assert.equal(
    siteReferences(defaultState(), "/api/media/" + "0".repeat(32)),
    false,
  );
});

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
test("page image API: auth, publication, optional cover and bottom clearing, stale edits and legacy editor preservation", async (t) => {
  const port = await freePort(),
    origin = "http://127.0.0.1:" + port,
    key = randomBytes(32).toString("hex"),
    staffKey = randomBytes(32).toString("hex");
  const child = spawn(process.execPath, ["app.js"], {
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: "development",
      APP_MODE: "demo",
      HOSTED_DEMO: "0",
      OPERATIONS_DEMO: "1",
      MONGO_URI: "",
      PUBLIC_ORIGIN: origin,
      TRUST_PROXY: "0",
      ADMIN_KEY: key,
      STAFF_KEY: staffKey,
      SESSION_SECRET: randomBytes(32).toString("hex"),
      HIMALAYATRAIL_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => child.kill("SIGTERM"));
  let logs = "";
  child.stdout.on("data", (d) => (logs += d));
  child.stderr.on("data", (d) => (logs += d));
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(origin + "/api/health")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal((await fetch(origin + "/api/health")).status, 200, logs);
  const base = "/api/admin",
    cms = base + "/cms";
  async function req(
    path,
    {
      method = "GET",
      body,
      auth = {},
      mime = "application/json",
      requestOrigin = origin,
      omitCsrf = false,
    } = {},
  ) {
    const headers = {};
    if (auth.cookie) headers.cookie = auth.cookie;
    if (auth.csrf && !omitCsrf) headers["x-csrf-token"] = auth.csrf;
    if (method !== "GET") {
      headers.origin = requestOrigin;
      headers["content-type"] = mime;
      if (mime !== "application/json") headers["x-image-name"] = "Page sample";
    }
    const r = await fetch(origin + path, {
      method,
      headers,
      ...(body !== undefined
        ? { body: mime === "application/json" ? JSON.stringify(body) : body }
        : {}),
    });
    const data = r.headers.get("content-type")?.startsWith("image/")
      ? Buffer.from(await r.arrayBuffer())
      : await r.json();
    return {
      status: r.status,
      data,
      headers: r.headers,
      cookie: r.headers.get("set-cookie"),
    };
  }
  const login = async (key) => {
    const r = await req(base + "/login", { method: "POST", body: { key } });
    assert.equal(r.status, 200);
    return { cookie: r.cookie.split(";")[0], csrf: r.data.csrf };
  };
  const owner = await login(key),
    staff = await login(staffKey);
  const admin = (await req(cms, { auth: owner })).data;
  const pages = admin.state.site.pages;
  assert.equal(admin.pageImageSlots.about.length, 4);
  assert.equal(admin.pageImageSlots.shop.length, 2);
  const before = (await req(base + "/operations/state", { auth: owner })).data;
  const upload = await req(cms + "/media", {
    method: "POST",
    body: png,
    auth: owner,
    mime: "image/png",
  });
  assert.equal(upload.status, 201);
  const asset = upload.data.media.path;
  assert.equal((await req(asset)).status, 404);
  const photo = { image: asset, imageAlt: "Sample page photograph" },
    empty = { image: "", imageAlt: "" };
  const update = (name, b, extra = {}) =>
    req(cms + "/pages/" + name, {
      method: "PUT",
      body: b,
      auth: owner,
      ...extra,
    });
  const about = { ...pages.about, images: { workshop: photo }, revision: 0 };
  assert.equal((await update("about", about, { auth: staff })).status, 403);
  assert.equal((await update("about", about, { omitCsrf: true })).status, 403);
  assert.equal(
    (await update("about", about, { requestOrigin: "https://outside.invalid" }))
      .status,
    403,
  );
  assert.equal((await update("about", about)).status, 200);
  assert.equal(
    (await req("/api/site")).data.pages.about.images.workshop.image,
    asset,
  );
  const publicPhoto = await req(asset);
  assert.equal(publicPhoto.status, 200);
  assert.ok(publicPhoto.data.equals(png));
  assert.match(publicPhoto.headers.get("cache-control"), /no-store/);
  assert.equal((await update("about", about)).status, 409);
  // A client without the new images property must not erase the chosen image.
  assert.equal(
    (
      await update("about", {
        title: "Updated heading",
        description: pages.about.description,
        revision: 1,
      })
    ).status,
    200,
  );
  assert.equal(
    (await req("/api/site")).data.pages.about.images.workshop.image,
    asset,
  );
  // Optional slots support both public placement and intentional removal.
  assert.equal(
    (
      await update("shop", {
        ...pages.shop,
        images: { cover: photo, bottom: photo },
        revision: 2,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await update("contact", {
        ...pages.contact,
        images: { cover: photo, bottom: photo },
        revision: 3,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await update("about", {
        ...pages.about,
        images: { workshop: pages.about.images.workshop },
        revision: 4,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await update("shop", {
        ...pages.shop,
        images: { cover: empty, bottom: empty },
        revision: 5,
      })
    ).status,
    200,
  );
  assert.equal((await req(asset)).status, 200, "Contact still uses it");
  assert.equal(
    (
      await update("contact", {
        ...pages.contact,
        images: { cover: empty, bottom: empty },
        revision: 6,
      })
    ).status,
    200,
  );
  assert.equal(
    (await req(asset)).status,
    404,
    "No public page references the image now",
  );
  const publicSite = (await req("/api/site")).data;
  assert.equal(publicSite.pages.shop.images.cover.image, "");
  assert.equal(publicSite.pages.contact.images.bottom.image, "");
  assert.equal(publicSite.homepage.title, admin.state.site.homepage.title);
  const after = (await req(base + "/operations/state", { auth: owner })).data;
  for (const k of [
    "products",
    "stock",
    "orders",
    "jobs",
    "payments",
    "valuationEntries",
  ])
    assert.deepEqual(after[k], before[k], k);
});
