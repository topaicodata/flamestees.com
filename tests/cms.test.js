import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { memoryCmsRepository, MEDIA_LIMIT } from "../cms/repository.js";
import { validateUpload } from "../cms/media.js";
import {
  validateProduct,
  validateSettings,
  validateStory,
  staticImages,
  publicSite,
} from "../cms/validation.js";
import { defaultState } from "../cms/defaults.js";
import {
  configureCatalogue,
  listProducts,
  getProduct,
  createProduct,
  updateProduct,
  listAdminProducts,
} from "../services/productService.js";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/PKcAAAAASUVORK5CYII=",
  "base64",
);
const jpeg = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDXooor8zP0I//Z",
  "base64",
);
const webp = await readFile(
  new URL("../frontend/images/identity.webp", import.meta.url),
);
const product = {
  id: "sample-demo-jacket",
  name: "Sample demo jacket",
  category: "trekking",
  description: "Fictitious product for tests.",
  price: 1500,
  status: "available",
  images: ["/images/identity.webp"],
  sizes: ["S", "M"],
  colors: ["Orange"],
  featured: true,
  published: false,
  imageNote: "",
};
test("CMS validates product data, publication, category, prices and safe local image references", async () => {
  const repo = memoryCmsRepository(),
    state = defaultState();
  assert.ok(staticImages.includes("/images/legacy-theme/joggingflip.webp"));
  assert.deepEqual(
    await validateProduct(product, state.categories, repo),
    product,
  );
  for (const change of [
    { price: null },
    { price: 1.234 },
    { category: "missing" },
    { images: ["https://evil.invalid/x.png"] },
    { images: ["/images/../app.js"] },
    { images: ["/images/missing.png"] },
    { images: ["/api/media/" + "0".repeat(32)] },
    { published: "true" },
    { sizes: ["M", "m"] },
    { id: "bad/id" },
  ])
    await assert.rejects(
      validateProduct({ ...product, ...change }, state.categories, repo),
      { status: 400 },
    );
  assert.throws(
    () =>
      validateSettings({
        ...state.site.settings,
        instagram: "https://evil.invalid/",
      }),
    { status: 400 },
  );
  assert.throws(
    () =>
      validateSettings({
        ...state.site.settings,
        facebook: "javascript:alert(1)",
      }),
    { status: 400 },
  );
  const story = await validateStory(
    {
      id: "sample",
      title: "Demo",
      excerpt: "Sample",
      body: "Plain text only",
      image: "/images/identity.webp",
      imageAlt: "Example",
      published: false,
    },
    repo,
  );
  state.site.stories.push(story);
  assert.equal(publicSite(state).stories.length, 0);
  story.published = true;
  assert.equal(publicSite(state).stories.length, 1);
});
test("CMS memory repository rejects stale edits and bounds media slots; validates image type, bytes and dimensions", async () => {
  const repo = memoryCmsRepository(),
    before = await repo.read();
  assert.equal(before.revision, 0);
  await repo.mutate(0, (s) => (s.site.homepage.title = "Changed"));
  await assert.rejects(
    repo.mutate(0, (s) => (s.site.homepage.title = "Stale")),
    { status: 409 },
  );
  assert.equal((await repo.read()).state.site.homepage.title, "Changed");
  const a = validateUpload(png, "image/png", "Sample");
  assert.equal(a.width, 1);
  assert.equal(a.height, 1);
  const j = validateUpload(jpeg, "image/jpeg", "Sample JPEG");
  assert.equal(j.width, 2);
  assert.equal(j.height, 2);
  const b = validateUpload(webp, "image/webp", "Sample webp");
  assert.ok(b.width > 1);
  assert.ok(b.height > 1);
  assert.throws(() => validateUpload(png, "image/jpeg", "Mismatch"), {
    status: 400,
  });
  assert.throws(
    () => validateUpload(Buffer.from("<svg/>"), "image/svg+xml", "Unsafe"),
    { status: 415 },
  );
  assert.throws(
    () => validateUpload(Buffer.alloc(1_500_001), "image/png", "Large"),
    { status: 413 },
  );
  assert.throws(
    () =>
      validateUpload(
        Buffer.from(png.subarray(0, -4)),
        "image/png",
        "Truncated",
      ),
    { status: 400 },
  );
  const huge = Buffer.from(png);
  huge.writeUInt32BE(2401, 16);
  assert.throws(() => validateUpload(huge, "image/png", "Too wide"), {
    status: 400,
  });
  for (let i = 0; i < MEDIA_LIMIT; i++)
    await repo.addMedia({ ...a, _id: randomBytes(16).toString("hex") });
  await assert.rejects(
    repo.addMedia({ ...a, _id: randomBytes(16).toString("hex") }),
    { status: 409 },
  );
  assert.equal((await repo.listMedia()).length, 80);
  assert.ok(!(await repo.listMedia())[0].data);
});
test("catalogue memory publication does not mutate seeds, supports stable IDs and optimistic revision", async () => {
  configureCatalogue({ operationsDemo: true, mongoUri: "" });
  assert.equal((await listProducts()).length, 8);
  const p = await createProduct(product);
  assert.equal(p.revision, 0);
  assert.equal(await getProduct(p.id), null);
  await assert.rejects(createProduct(product), { status: 409 });
  const q = await updateProduct(p.id, { ...product, published: true }, 0);
  assert.equal(q.revision, 1);
  assert.equal((await getProduct(p.id)).name, p.name);
  assert.equal((await getProduct(p.id)).revision, undefined);
  assert.equal((await listAdminProducts()).length, 9);
  await assert.rejects(updateProduct(p.id, product, 0), { status: 409 });
  await updateProduct(p.id, product, 1);
  assert.equal(await getProduct(p.id), null);
  configureCatalogue({ operationsDemo: false, mongoUri: "" });
  assert.equal((await listProducts()).length, 8);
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
test("CMS HTTP end to end: auth/CSRF/origin, draft visibility, media privacy, category and site publication, no operational mutation", async (t) => {
  const port = await freePort(),
    origin = "http://127.0.0.1:" + port,
    owner = randomBytes(32).toString("hex"),
    legacy = randomBytes(32).toString("hex"),
    base = "/api/admin",
    cms = base + "/cms";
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
      ADMIN_KEY: owner,
      STAFF_KEY: legacy,
      SESSION_SECRET: randomBytes(32).toString("hex"),
      HIMALAYATRAIL_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (d) => (logs += d));
  child.stderr.on("data", (d) => (logs += d));
  t.after(() => child.kill("SIGTERM"));
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(origin + "/api/health")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal((await fetch(origin + "/api/health")).status, 200, logs);
  async function req(
    path,
    {
      method = "GET",
      body,
      auth = {},
      requestOrigin = origin,
      omitCsrf = false,
      mime = "application/json",
    } = {},
  ) {
    const headers = {};
    if (auth.cookie) headers.cookie = auth.cookie;
    if (auth.csrf && !omitCsrf) headers["x-csrf-token"] = auth.csrf;
    if (method !== "GET") {
      headers.origin = requestOrigin;
      headers["content-type"] = mime;
      if (mime !== "application/json") headers["x-image-name"] = "Sample image";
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
  const authFrom = (r) => ({
    cookie: r.cookie.split(";")[0],
    csrf: r.data.csrf,
  });
  const login = async (key) =>
    authFrom(await req(base + "/login", { method: "POST", body: { key } }));
  const admin = await login(owner),
    staff = await login(legacy);
  const get = (path) => req(path, { auth: admin }),
    write = (path, body, method = "PUT", extra = {}) =>
      req(cms + path, { method, body, auth: admin, ...extra });
  assert.equal((await req(cms)).status, 401);
  assert.equal((await req(cms, { auth: staff })).status, 403);
  const before = (await get(base + "/operations/state")).data;
  const initial = (await get(cms)).data;
  assert.equal(initial.products.length, 8);
  assert.equal(initial.temporary, true);
  assert.equal(
    (await write("/products", product, "POST", { omitCsrf: true })).status,
    403,
  );
  assert.equal(
    (
      await write("/products", product, "POST", {
        requestOrigin: "https://outside.invalid",
      })
    ).status,
    403,
  );
  assert.equal(
    (await write("/products", product, "POST", { auth: staff })).status,
    403,
  );
  // First-login staff accounts cannot bypass the gate, and Sales keeps inquiry access only.
  const password = randomBytes(16).toString("hex"),
    username = "cms-sales";
  assert.equal(
    (
      await req(base + "/staff", {
        method: "POST",
        auth: admin,
        body: { username, name: "CMS sales", role: "sales", password },
      })
    ).status,
    201,
  );
  const first = await req(base + "/login", {
    method: "POST",
    body: { username, password },
  });
  assert.equal(first.data.mustChangePassword, true);
  assert.equal((await req(cms, { auth: authFrom(first) })).status, 403);
  const changed = await req(base + "/password", {
    method: "POST",
    auth: authFrom(first),
    body: {
      currentPassword: password,
      newPassword: randomBytes(16).toString("hex"),
    },
  });
  assert.equal(changed.status, 200);
  assert.equal((await req(cms, { auth: authFrom(changed) })).status, 403);
  const upload = await write("/media", png, "POST", { mime: "image/png" });
  assert.equal(upload.status, 201, JSON.stringify(upload.data));
  const m = upload.data.media;
  assert.equal((await req(m.path)).status, 404);
  assert.equal((await req(cms + "/media/" + m.id)).status, 401);
  const preview = await get(cms + "/media/" + m.id);
  assert.equal(preview.status, 200);
  assert.ok(preview.data.equals(png));
  assert.equal(
    (
      await write("/media", Buffer.from("<svg/>"), "POST", {
        mime: "image/svg+xml",
      })
    ).status,
    415,
  );
  assert.equal(
    (await write("/categories/demo-gear", { name: "Demo gear", revision: 0 }))
      .status,
    200,
  );
  assert.equal(
    (await write("/categories/stale", { name: "Stale", revision: 0 })).status,
    409,
  );
  const p = { ...product, category: "demo-gear", images: [m.path] };
  const created = await write("/products", p, "POST");
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal((await req("/api/products/" + p.id)).status, 404);
  assert.equal((await req("/api/products")).data.products.length, 8);
  assert.equal((await req(m.path)).status, 404);
  const pub = await write("/products/" + p.id, {
    ...p,
    published: true,
    revision: 0,
  });
  assert.equal(pub.status, 200);
  assert.equal((await req("/api/products/" + p.id)).data.product.name, p.name);
  const image = await req(m.path);
  assert.equal(image.status, 200);
  assert.ok(image.data.equals(png));
  assert.equal(image.headers.get("x-content-type-options"), "nosniff");
  assert.match(image.headers.get("cache-control"), /no-store/);
  assert.equal(
    (await write("/products/" + p.id, { ...p, revision: 0 })).status,
    409,
  );
  assert.equal(
    (await write("/products/" + p.id, { ...p, revision: 1 })).status,
    200,
  );
  assert.equal((await req(m.path)).status, 404);
  const home = {
    ...initial.state.site.homepage,
    title: "Demo title",
    image: m.path,
    revision: 1,
  };
  assert.equal((await write("/home", home)).status, 200);
  assert.equal((await req("/api/site")).data.homepage.title, "Demo title");
  assert.equal((await req(m.path)).status, 200);
  const story = {
    id: "demo-story",
    title: "Story",
    excerpt: "Fictitious",
    body: "Example story",
    image: m.path,
    imageAlt: "Sample",
    published: false,
    revision: 2,
  };
  assert.equal((await write("/stories", story, "POST")).status, 201);
  assert.equal((await req("/api/site")).data.stories.length, 0);
  assert.equal(
    (
      await write("/stories/demo-story", {
        ...story,
        published: true,
        revision: 3,
      })
    ).status,
    200,
  );
  assert.equal((await req("/api/site")).data.stories[0].title, "Story");
  assert.equal(
    (
      await write("/promotion", {
        enabled: true,
        text: "Demo offer",
        link: "/shop.html",
        label: "Browse",
        revision: 4,
      })
    ).status,
    200,
  );
  assert.equal((await req("/api/site")).data.promotion.text, "Demo offer");
  const after = (await get(base + "/operations/state")).data;
  for (const key of [
    "products",
    "stock",
    "orders",
    "jobs",
    "payments",
    "valuationEntries",
  ])
    assert.deepEqual(after[key], before[key], key);
  const anon = await req("/api/site");
  assert.equal(anon.data.revision, undefined);
  assert.match(anon.headers.get("cache-control"), /no-store/);
});
