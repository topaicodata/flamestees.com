import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import {
  memoryStaffRepository,
  staffService,
  verifyPassword,
} from "../administration/staff.js";
import { canAct, STAFF_ROLES } from "../operations/access.js";
import { makeDemoState } from "../operations/demoData.js";
import { projectState, execute } from "../operations/engine.js";

const passwd = () => randomBytes(18).toString("hex");
test("staff password storage, case-insensitive uniqueness, reserved roles, history and revocation", async () => {
  const repo = memoryStaffRepository(),
    service = staffService(repo),
    temp = passwd(),
    next = passwd();
  const payload = {
    username: "  Worker.One ",
    name: "Sample worker",
    role: "sales",
    password: temp,
  };
  const a = await service.create(payload);
  assert.equal(a.username, "worker.one");
  assert.equal(a.mustChange, true);
  assert.equal(a.passwordHash, undefined);
  assert.equal(a.authVersion, undefined);
  assert.equal(a.history[0].action, "created");
  const raw = await repo.get(a.username);
  assert.match(raw.passwordHash, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
  assert.notEqual(raw.passwordHash, temp);
  assert.equal(await verifyPassword(temp, raw.passwordHash), true);
  assert.equal(await verifyPassword("incorrect", raw.passwordHash), false);
  await assert.rejects(
    () => service.create({ ...payload, username: "WORKER.ONE" }),
    { status: 409 },
  );
  await assert.rejects(
    () => service.create({ ...payload, username: "owner" }),
    { status: 400 },
  );
  await assert.rejects(
    () => service.create({ ...payload, username: "other", role: "owner" }),
    { status: 400 },
  );
  await assert.rejects(
    () => service.create({ ...payload, username: "short", password: "short" }),
    { status: 400 },
  );
  const login = await service.authenticate("WORKER.ONE", temp);
  assert.ok(login);
  await assert.rejects(
    () =>
      service.changePassword(login._id, login.authVersion, {
        currentPassword: temp,
        newPassword: temp,
      }),
    { status: 400 },
  );
  const changed = await service.changePassword(login._id, login.authVersion, {
    currentPassword: temp,
    newPassword: next,
  });
  assert.equal(changed.mustChange, false);
  assert.equal(await service.validate(login._id, login.authVersion), null);
  assert.equal(await service.authenticate(login._id, temp), null);
  assert.ok(await service.authenticate(login._id, next));
  await service.update(login._id, {
    name: "Sample worker",
    role: "finance",
    active: true,
  });
  assert.equal(await service.validate(login._id, changed.authVersion), null);
  assert.equal((await service.authenticate(login._id, next)).role, "finance");
  await service.update(login._id, {
    name: "Sample worker",
    role: "finance",
    active: false,
  });
  assert.equal(await service.authenticate(login._id, next), null);
  const listed = await service.list();
  assert.equal(listed[0].active, false);
  assert.equal(listed[0].passwordHash, undefined);
  assert.equal(listed[0].history.length, 4);
});
test("fixed role action policy and projections do not expose restricted data", () => {
  const state = makeDemoState();
  const expected = {
    sales: [
      "customer-create",
      "customer-update",
      "quote-create",
      "quote-update",
      "order-confirm",
      "order-cancel",
      "order-deliver",
    ],
    production: ["job-stage", "job-qc", "material-issue"],
    inventory: [
      "material-create",
      "stock-adjust",
      "supplier-create",
      "purchase-create",
      "purchase-update",
      "purchase-confirm",
      "purchase-cancel",
      "purchase-receive",
    ],
    finance: ["payment-create", "expense-create", "purchase-pay"],
  };
  const universe = [
    ...Object.values(expected).flat(),
    "product-create",
    "product-update",
    "stock-opening-cost",
    "job-cost-approve",
    "staff-create",
    "unknown",
  ];
  for (const role of STAFF_ROLES)
    for (const action of universe)
      assert.equal(
        canAct(role, action),
        expected[role].includes(action),
        role + " " + action,
      );
  for (const role of STAFF_ROLES)
    assert.throws(() => execute(state, "stock-opening-cost", {}, role), {
      status: 403,
    });
  const sale = projectState(state, "sales");
  assert.ok(sale.customers.length);
  assert.ok(sale.products[0].priceCents >= 0);
  assert.equal(sale.expenses, undefined);
  assert.equal(sale.costing, undefined);
  assert.equal(sale.purchases, undefined);
  assert.equal(sale.orders[0].directExpensesCents, undefined);
  assert.equal(sale.stock[0].costValueCents, undefined);
  assert.equal(sale.jobs[0].recordedCostCents, undefined);
  const prod = projectState(state, "production");
  assert.equal(prod.customers, undefined);
  assert.equal(prod.products[0].priceCents, undefined);
  assert.equal(prod.stock[0].costValueCents, undefined);
  const inv = projectState(state, "inventory");
  assert.equal(inv.customers, undefined);
  assert.equal(inv.orders, undefined);
  assert.equal(inv.payments, undefined);
  assert.equal(inv.costing, undefined);
  assert.equal(inv.products[0].priceCents, undefined);
  const fin = projectState(state, "finance");
  assert.ok(fin.costing);
  assert.ok(fin.expenses);
  assert.equal(fin.audit, undefined);
  assert.throws(() => projectState(state, "unknown"), { status: 401 });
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
test("staff HTTP lifecycle, first login gate, role restrictions, named audit, documents and immediate session revocation", async (t) => {
  const port = await freePort(),
    origin = "http://127.0.0.1:" + port,
    owner = passwd(),
    base = "/api/admin",
    ops = base + "/operations";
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
      STAFF_KEY: "",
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
  async function req(
    path,
    {
      method = "GET",
      body,
      auth = {},
      requestOrigin = origin,
      omitCsrf = false,
    } = {},
  ) {
    const headers = {};
    if (auth.cookie) headers.cookie = auth.cookie;
    if (auth.csrf && !omitCsrf) headers["x-csrf-token"] = auth.csrf;
    if (method !== "GET") {
      headers.origin = requestOrigin;
      headers["content-type"] = "application/json";
    }
    const r = await fetch(origin + path, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await r.json();
    return {
      status: r.status,
      data,
      cookie: r.headers.get("set-cookie"),
      headers: r.headers,
    };
  }
  const authFrom = (r) => ({
    cookie: r.cookie.split(";")[0],
    csrf: r.data.csrf,
  });
  const login = async (body) => {
    const r = await req(base + "/login", { method: "POST", body });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return { auth: authFrom(r), data: r.data };
  };
  const admin = (await login({ key: owner })).auth;
  const act = (action, body, auth = admin) =>
    req(ops + "/actions/" + action, { method: "POST", body, auth });
  const create = (role, auth = admin, extra = {}) =>
    req(base + "/staff", {
      method: "POST",
      body: {
        username: role + "-sample",
        name: role + " sample",
        role,
        password: passwd(),
        ...extra,
      },
      auth,
    });
  assert.equal((await req(base + "/staff")).status, 401);
  assert.equal((await req(base + "/staff", { auth: admin })).status, 200);
  const accounts = {};
  const passwords = {};
  for (const role of STAFF_ROLES) {
    const p = passwd();
    passwords[role] = p;
    const r = await create(role, admin, { password: p });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.account.passwordHash, undefined);
    const first = await login({ username: role + "-sample", password: p });
    assert.equal(first.data.mustChangePassword, true);
    assert.equal((await req(ops + "/state", { auth: first.auth })).status, 403);
    assert.equal(
      (await req(base + "/staff", { auth: first.auth })).status,
      403,
    );
    const next = passwd();
    const change = await req(base + "/password", {
      method: "POST",
      auth: first.auth,
      body: { currentPassword: p, newPassword: next },
    });
    assert.equal(change.status, 200);
    assert.equal(change.data.mustChangePassword, false);
    assert.notEqual(change.data.csrf, first.auth.csrf);
    assert.equal((await req(ops + "/state", { auth: first.auth })).status, 401);
    accounts[role] = authFrom(change);
    passwords[role] = next;
  }
  const { sales, production, inventory, finance } = accounts;
  assert.equal(
    (await create("sales", sales, { username: "escalate", role: "owner" }))
      .status,
    403,
  );
  const noCsrf = await req(base + "/staff", {
    method: "POST",
    auth: admin,
    omitCsrf: true,
    body: {
      username: "blocked",
      name: "Blocked",
      role: "sales",
      password: passwd(),
    },
  });
  assert.equal(noCsrf.status, 403);
  const originDenied = await req(base + "/staff", {
    method: "POST",
    auth: admin,
    requestOrigin: "https://example.invalid",
    body: {
      username: "blocked",
      name: "Blocked",
      role: "sales",
      password: passwd(),
    },
  });
  assert.equal(originDenied.status, 403);
  for (const role of STAFF_ROLES) {
    const r = await req(ops + "/state", { auth: accounts[role] });
    assert.equal(r.status, 200);
    assert.equal(r.data.role, role);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(r.data.audit, undefined);
  }
  let r = await act("customer-create", { name: "Named sales customer" }, sales);
  assert.equal(r.status, 200);
  const customer = r.data.id;
  const state = (await req(ops + "/state", { auth: admin })).data;
  assert.ok(
    state.audit.some(
      (x) =>
        x.targetId === customer &&
        x.actorId === "sales-sample" &&
        x.actorName === "sales sample",
    ),
  );
  const product = state.products[0],
    order = await act(
      "quote-create",
      {
        customerId: customer,
        dueDate: "2028-01-01",
        salesType: "retail",
        source: "walk-in",
        lines: [{ productId: product.id, quantity: 1, unitPrice: 200 }],
      },
      sales,
    );
  assert.equal(order.status, 200);
  assert.equal(
    (await act("order-confirm", { id: order.data.id }, sales)).status,
    200,
  );
  assert.equal(
    (
      await act(
        "payment-create",
        {
          orderId: order.data.id,
          amount: 100,
          method: "cash",
          reference: "NAMEDPAY",
          date: "2028-01-01",
        },
        sales,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await act(
        "payment-create",
        {
          orderId: order.data.id,
          amount: 100,
          method: "cash",
          reference: "NAMEDPAY",
          date: "2028-01-01",
        },
        finance,
      )
    ).status,
    200,
  );
  assert.equal(
    (await act("customer-create", { name: "Denied" }, production)).status,
    403,
  );
  assert.equal((await act("stock-opening-cost", {}, finance)).status, 403);
  const raw = await act(
    "material-create",
    { code: "NAMEDRAW", name: "Named material", unit: "m" },
    inventory,
  );
  assert.equal(raw.status, 200);
  const supplier = await act(
    "supplier-create",
    { name: "Named supplier", type: "material" },
    inventory,
  );
  assert.equal(supplier.status, 200);
  const po = await act(
    "purchase-create",
    {
      category: "raw-material",
      supplierId: supplier.data.id,
      dueDate: "2028-01-01",
      lines: [{ stockId: raw.data.id, quantity: 2, unitPrice: 100 }],
    },
    inventory,
  );
  assert.equal(po.status, 200);
  assert.equal(
    (await act("purchase-confirm", { id: po.data.id }, inventory)).status,
    200,
  );
  const purchase = (
    await req(ops + "/state", { auth: inventory })
  ).data.purchases.find((p) => p.id === po.data.id);
  assert.equal(
    (
      await act(
        "purchase-receive",
        {
          id: po.data.id,
          date: "2028-01-01",
          reference: "NAMEDGRN",
          lines: [{ lineId: purchase.lines[0].id, quantity: 2 }],
        },
        inventory,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await act(
        "purchase-pay",
        {
          id: po.data.id,
          amount: 100,
          method: "cash",
          date: "2028-01-01",
          reference: "NAMEDOUT",
        },
        inventory,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await act(
        "purchase-pay",
        {
          id: po.data.id,
          amount: 100,
          method: "cash",
          date: "2028-01-01",
          reference: "NAMEDOUT",
        },
        finance,
      )
    ).status,
    200,
  );
  assert.equal(
    (await act("purchase-cancel", { id: po.data.id }, finance)).status,
    403,
  );
  const salesDocs = (await req(ops + "/documents", { auth: sales })).data;
  assert.ok(salesDocs.orders.length);
  assert.equal(salesDocs.purchases.length, 0);
  const purchaseDocs = (await req(ops + "/documents", { auth: inventory }))
    .data;
  assert.ok(purchaseDocs.purchases.length);
  assert.equal(purchaseDocs.orders.length, 0);
  assert.equal(
    (await req(ops + "/documents/purchases/" + po.data.id, { auth: sales }))
      .status,
    403,
  );
  assert.equal(
    (await req(ops + "/documents/" + order.data.id, { auth: inventory }))
      .status,
    403,
  );
  assert.equal(
    (
      await req(ops + "/documents/profile", {
        method: "PUT",
        auth: finance,
        body: { name: "Denied" },
      })
    ).status,
    403,
  );
  const report = ops + "/finance/report?from=2028-01-01&to=2028-01-01";
  assert.equal((await req(report, { auth: finance })).status, 200);
  assert.equal((await req(report, { auth: sales })).status, 403);
  const second = (
    await login({ username: "sales-sample", password: passwords.sales })
  ).auth;
  const resetPass = passwd();
  assert.equal(
    (
      await req(base + "/staff/sales-sample/reset-password", {
        method: "POST",
        auth: admin,
        body: { password: resetPass },
      })
    ).status,
    200,
  );
  assert.equal((await req(ops + "/state", { auth: sales })).status, 401);
  assert.equal((await req(ops + "/state", { auth: second })).status, 401);
  const changed = await login({
    username: "sales-sample",
    password: resetPass,
  });
  assert.equal(changed.data.mustChangePassword, true);
  assert.equal(
    (
      await req(base + "/staff/sales-sample", {
        method: "PATCH",
        auth: admin,
        body: { name: "Retired", role: "finance", active: false },
      })
    ).status,
    200,
  );
  assert.equal(
    (await req(base + "/session", { auth: changed.auth })).data.authenticated,
    false,
  );
  assert.equal(
    (
      await req(base + "/login", {
        method: "POST",
        body: { username: "sales-sample", password: resetPass },
      })
    ).status,
    401,
  );
  const list = await req(base + "/staff", { auth: admin });
  assert.equal(list.data.accounts.length, 4);
  assert.ok(!JSON.stringify(list.data).includes("passwordHash"));
});
