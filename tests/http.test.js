import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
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
test("HTTP: security, public store, owner and production roles, order/payment/job/stock end to end", async (t) => {
  const port = await freePort(),
    origin = "http://127.0.0.1:" + port,
    owner = key(),
    staff = key(),
    secret = key();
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
      SESSION_SECRET: secret,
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
  const request = async (
    path,
    { method = "GET", body, cookie, csrf, requestOrigin = origin } = {},
  ) => {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (csrf) headers["x-csrf-token"] = csrf;
    if (method !== "GET") {
      headers.origin = requestOrigin;
      headers["content-type"] = "application/json";
    }
    const response = await fetch(origin + path, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: response.status,
      data: await response.json(),
      cookie: response.headers.get("set-cookie"),
      headers: response.headers,
    };
  };
  const api = "/api/admin/operations";
  assert.equal((await request(api + "/state")).status, 401);
  assert.equal((await request("/api/products")).data.products.length, 8);
  assert.equal((await fetch(origin + "/")).status, 200);
  assert.equal((await fetch(origin + "/operations")).status, 200);
  assert.equal(
    (await fetch(origin + "/models/operationsWorkspace.js")).status,
    404,
  );
  assert.equal(
    (
      await request("/api/inquiries", {
        method: "POST",
        body: { name: "test" },
      })
    ).status,
    503,
  );
  const bad = await request("/api/admin/login", {
    method: "POST",
    body: { key: "wrong" },
  });
  assert.equal(bad.status, 401);
  assert.equal(
    (
      await request("/api/admin/login", {
        method: "POST",
        body: { key: owner },
        requestOrigin: "http://evil.invalid",
      })
    ).status,
    403,
  );
  const login = await request("/api/admin/login", {
    method: "POST",
    body: { key: owner },
  });
  assert.equal(login.status, 200);
  assert.equal(login.data.role, "owner");
  assert.match(login.cookie, /HttpOnly/);
  assert.match(login.cookie, /SameSite=Lax/);
  const session = { cookie: login.cookie.split(";")[0], csrf: login.data.csrf };
  const getState = async (auth) => (await request(api + "/state", auth)).data;
  const act = async (action, body, auth = session, expected = 200) => {
    const r = await request(api + "/actions/" + action, {
      method: "POST",
      body,
      ...auth,
    });
    assert.equal(r.status, expected, JSON.stringify(r.data));
    return r.data;
  };
  assert.equal(
    (
      await request(api + "/actions/customer-create", {
        method: "POST",
        body: { name: "X" },
        cookie: session.cookie,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(api + "/actions/customer-create", {
        method: "POST",
        body: { name: "X" },
        ...session,
        requestOrigin: "http://evil.invalid",
      })
    ).status,
    403,
  );
  const initial = await getState(session);
  assert.equal(initial.mode, "local-demo");
  assert.ok(initial.jobs.length > 0);
  const c = await act("customer-create", {
    name: "HTTP demo",
    email: "case@example.invalid",
  });
  const p = await act("product-create", {
    sku: "HTTP-TEST",
    name: "HTTP product",
    price: "200",
  });
  const v = await act("supplier-create", {
    name: "HTTP vendor",
    type: "manufacturer",
  });
  const q = await act("quote-create", {
    customerId: c.id,
    salesType: "wholesale",
    source: "walk-in",
    dueDate: "2028-01-01",
    lines: [{ productId: p.id, quantity: 4, unitPrice: "200" }],
  });
  await act("order-confirm", { id: q.id });
  let state = await getState(session),
    order = state.orders.find((o) => o.id === q.id);
  assert.equal(order.totalCents, 80000);
  await act("payment-create", {
    orderId: q.id,
    amount: "100",
    method: "cash",
    reference: "HTTP-R",
    date: "2028-01-01",
  });
  await act(
    "payment-create",
    {
      orderId: q.id,
      amount: "999",
      method: "cash",
      reference: "HTTP-OVER",
      date: "2028-01-01",
    },
    session,
    409,
  );
  const j = await act("job-create", {
    productId: p.id,
    quantity: 4,
    manufacturing: "outsourced",
    supplierId: v.id,
    dueDate: "2028-01-01",
    allocations: [{ orderId: q.id, lineId: order.lines[0].id, quantity: 4 }],
  });
  await act("job-stage", { id: j.id, stage: "completed" }, session, 409);
  const staffLogin = await request("/api/admin/login", {
    method: "POST",
    body: { key: staff },
  });
  assert.equal(staffLogin.data.role, "production");
  const staffAuth = {
    cookie: staffLogin.cookie.split(";")[0],
    csrf: staffLogin.data.csrf,
  };
  const projection = await getState(staffAuth);
  assert.equal(projection.customers, undefined);
  assert.equal(projection.payments, undefined);
  assert.equal(projection.products[0].priceCents, undefined);
  assert.equal((await request("/api/admin/inquiries", staffAuth)).status, 403);
  await act("expense-create", { amount: "10" }, staffAuth, 403);
  await act("job-stage", { id: j.id, stage: "outsourced" }, staffAuth);
  await act("job-stage", { id: j.id, stage: "qc" }, staffAuth);
  await act(
    "job-qc",
    { id: j.id, accepted: 4, rejected: 0, rework: 0 },
    staffAuth,
  );
  await act("job-stage", { id: j.id, stage: "completed" }, staffAuth);
  await act("job-stage", { id: j.id, stage: "completed" }, staffAuth, 409);
  await act("order-deliver", {
    id: q.id,
    reference: "HTTP-SHIP",
    lines: [{ lineId: order.lines[0].id, quantity: 4 }],
  });
  state = await getState(session);
  order = state.orders.find((o) => o.id === q.id);
  assert.equal(order.status, "delivered");
  assert.equal(order.outstandingCents, 70000);
  assert.equal(state.stock.find((s) => s.productId === p.id).quantity, 0);
  await act("expense-create", {
    jobId: j.id,
    reference: "HTTP-E1",
    amount: "50",
    date: "2028-01-01",
    category: "outsourcing",
  });
  assert.equal(
    (await getState(session)).jobs.find((x) => x.id === j.id).recordedCostCents,
    5000,
  );
  await request("/api/admin/logout", { method: "POST", body: {}, ...session });
  assert.equal((await request(api + "/state", session)).status, 401);
});

test("default website preview stays read-only and admin-disabled without configuration", async (t) => {
  const port = await freePort(),
    origin = "http://127.0.0.1:" + port;
  const child = spawn(process.execPath, ["app.js"], {
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: "development",
      APP_MODE: "demo",
      OPERATIONS_DEMO: "0",
      MONGO_URI: "",
      PUBLIC_ORIGIN: origin,
      TRUST_PROXY: "0",
      ADMIN_KEY: "",
      STAFF_KEY: "",
      SESSION_SECRET: "",
      HIMALAYATRAIL_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => child.kill("SIGTERM"));
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(origin + "/api/health")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  const config = await (await fetch(origin + "/api/config")).json();
  assert.equal(config.inquiriesEnabled, false);
  assert.equal((await fetch(origin + "/api/admin/session")).status, 503);
  assert.equal((await fetch(origin + "/api/products")).status, 200);
  assert.equal((await fetch(origin + "/operations")).status, 200);
  const home = await (await fetch(origin + "/")).text();
  assert.ok(!home.includes('href="/operations"'));
  assert.ok(!home.includes('href="/admin"'));
});
