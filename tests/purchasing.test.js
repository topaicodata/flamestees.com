import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { emptyState, execute, projectState } from "../operations/engine.js";
import { memoryRepository } from "../operations/repository.js";
import {
  buildPurchaseDocument,
  purchaseDocumentOptions,
} from "../operations/documents.js";
const date = "2028-01-01";
function fixture() {
  const s = emptyState(),
    run = (a, b, role = "owner") => execute(s, a, b, role);
  const supplier = run("supplier-create", {
    name: "Demo supplier",
    type: "both",
    notes: "PRIVATE",
  });
  const other = run("supplier-create", {
    name: "Other supplier",
    type: "manufacturer",
  });
  const product = run("product-create", {
    sku: "TEE",
    name: "Trail tee",
    price: "500",
  });
  const raw = run("material-create", {
    code: "FAB",
    name: "Fabric",
    unit: "m",
  });
  const finished = s.stock.find((x) => x.productId === product.id);
  const customer = run("customer-create", { name: "Demo buyer" });
  const order = run("quote-create", {
    customerId: customer.id,
    salesType: "bulk",
    source: "walk-in",
    dueDate: date,
    lines: [{ productId: product.id, quantity: 10, unitPrice: "500" }],
  });
  run("order-confirm", { id: order.id });
  const job = run("job-create", {
    productId: product.id,
    manufacturing: "outsourced",
    supplierId: supplier.id,
    quantity: 10,
    dueDate: date,
    allocations: [
      { orderId: order.id, lineId: order.lines[0].id, quantity: 10 },
    ],
  });
  const create = (category, lines, supplierId = supplier.id) =>
    run("purchase-create", {
      category,
      supplierId,
      dueDate: date,
      lines,
      notes: "PRIVATE",
    });
  const confirm = (p) => run("purchase-confirm", { id: p.id });
  const receive = (p, quantity, reference) =>
    run("purchase-receive", {
      id: p.id,
      date,
      reference,
      lines: [{ lineId: p.lines[0].id, quantity }],
    });
  const pay = (p, amount, reference) =>
    run("purchase-pay", { id: p.id, date, method: "cash", amount, reference });
  return {
    s,
    run,
    supplier,
    other,
    product,
    raw,
    finished,
    order,
    job,
    create,
    confirm,
    receive,
    pay,
  };
}
test("raw materials: backward compatible draft, fractional receipts and cumulative rounding", () => {
  const f = fixture(),
    { s, raw, create, confirm, receive } = f;
  assert.deepEqual(projectState(s, "owner").purchases, []);
  const p = create("raw-material", [
    { stockId: raw.id, quantity: "1.005", unitPrice: "1.00" },
  ]);
  assert.equal(p.totalCents, 101);
  assert.equal(raw.quantity, 0);
  assert.throws(() => receive(p, "0.5", "A"), { status: 409 });
  confirm(p);
  const a = receive(p, "0.335", "A");
  assert.equal(p.status, "partial");
  assert.equal(raw.quantity, 0.335);
  const b = receive(p, "0.335", "B"),
    c = receive(p, "0.335", "C");
  assert.equal(p.status, "received");
  assert.equal(raw.quantity, 1.005);
  assert.equal(a.totalCents + b.totalCents + c.totalCents, p.totalCents);
  assert.equal(
    s.movements.filter((m) => m.reason === "purchase receipt").length,
    3,
  );
  assert.equal(s.movements[0].purchaseReceiptId, a.id);
  assert.throws(() => receive(p, "0.001", "D"), { status: 409 });
});
test("finished products: category/quantity validation, direct resale and duplicate receipt protection", () => {
  const { s, raw, finished, create, confirm, receive, run, order } = fixture();
  assert.throws(
    () =>
      create("finished-product", [
        { stockId: finished.id, quantity: "1.5", unitPrice: 10 },
      ]),
    { status: 400 },
  );
  assert.throws(
    () =>
      create("finished-product", [
        { stockId: raw.id, quantity: 1, unitPrice: 10 },
      ]),
    { status: 400 },
  );
  const p = create("finished-product", [
    { stockId: finished.id, quantity: 12, unitPrice: 50 },
  ]);
  confirm(p);
  receive(p, 3, "FIRST");
  assert.equal(finished.quantity, 3);
  assert.throws(() => receive(p, 1, "FIRST"), { status: 409 });
  assert.throws(() => receive(p, 10, "EXCESS"), { status: 409 });
  receive(p, 9, "SECOND");
  assert.equal(finished.quantity, 12);
  // Use a separate ready-stock order, unrelated to the active outsourced job.
  const q = run("quote-create", {
    customerId: order.customerId,
    salesType: "retail",
    source: "walk-in",
    dueDate: date,
    lines: [{ productId: finished.productId, quantity: 2, unitPrice: "100" }],
  });
  run("order-confirm", { id: q.id });
  run("order-deliver", {
    id: q.id,
    reference: "DIRECT",
    lines: [{ lineId: q.lines[0].id, quantity: 2 }],
  });
  assert.equal(finished.quantity, 10);
});
test("outsourced services: matching job/supplier, no stock change, cost on acceptance not payment", () => {
  const { s, job, other, create, confirm, receive, pay, run, order } =
    fixture();
  assert.throws(
    () =>
      create(
        "outsourced-service",
        [
          {
            jobId: job.id,
            description: "Stitching",
            unit: "pcs",
            quantity: 10,
            unitPrice: 20,
          },
        ],
        other.id,
      ),
    { status: 400 },
  );
  const p = create("outsourced-service", [
    {
      jobId: job.id,
      description: "Stitching",
      unit: "pcs",
      quantity: 10,
      unitPrice: 20,
    },
  ]);
  assert.throws(() => run("job-stage", { id: job.id, stage: "cancelled" }), {
    status: 409,
  });
  confirm(p);
  pay(p, "100", "ADV");
  assert.equal(projectState(s, "owner").jobs[0].recordedCostCents, 0);
  const stock = structuredClone(s.stock);
  receive(p, 4, "ACCEPT1");
  assert.deepEqual(s.stock, stock);
  let view = projectState(s, "owner");
  assert.equal(view.jobs[0].recordedCostCents, 8000);
  assert.equal(
    view.orders.find((o) => o.id === order.id).allocatedJobCostCents,
    8000,
  );
  assert.equal(view.summary.purchasing.advanceCents, 2000);
  receive(p, 6, "ACCEPT2");
  pay(p, "100", "FINAL");
  view = projectState(s, "owner");
  assert.equal(view.jobs[0].recordedCostCents, 20000);
  assert.equal(view.summary.recordedExpensesCents, 0);
  assert.equal(view.summary.recordedCashDifferenceCents, -20000);
  assert.equal(view.summary.purchasing.receivedPayableCents, 0);
  assert.deepEqual(s.stock, stock);
});
test("supplier advances, exact payment cap, balances, and cross-ledger duplicate reference guards", () => {
  const { s, raw, supplier, create, confirm, receive, pay, run } = fixture();
  const p = create("raw-material", [
    { stockId: raw.id, quantity: 10, unitPrice: 100 },
  ]);
  assert.throws(() => pay(p, 100, "ADV"), { status: 409 });
  confirm(p);
  pay(p, 300, "ADV");
  assert.throws(() => pay(p, 1, "ADV"), { status: 409 });
  assert.throws(() => pay(p, 701, "OVER"), { status: 409 });
  assert.throws(
    () =>
      run("expense-create", {
        category: "material",
        amount: 300,
        reference: "ADV",
        date,
      }),
    { status: 409 },
  );
  run("expense-create", {
    category: "transport",
    amount: 20,
    reference: "FREIGHT",
    date,
  });
  assert.throws(() => pay(p, 20, "FREIGHT"), { status: 409 });
  receive(p, 5, "PART");
  let view = projectState(s, "owner");
  assert.equal(view.summary.purchasing.receivedPayableCents, 20000);
  assert.equal(
    view.supplierBalances.find((x) => x.supplierId === supplier.id)
      .outstandingCents,
    70000,
  );
  assert.throws(() => run("purchase-cancel", { id: p.id }), { status: 409 });
  pay(p, 700, "SETTLE");
  view = projectState(s, "owner");
  assert.equal(view.summary.purchasing.supplierOutstandingCents, 0);
  assert.equal(view.summary.purchasing.advanceCents, 50000);
  assert.equal(view.summary.recordedCashDifferenceCents, -102000);
});
test("purchase drafts editable, confirmed frozen, rejected multi-line receipt rolls back", async () => {
  const { s, raw, create, confirm, run } = fixture();
  const raw2 = run("material-create", {
    code: "ZIP",
    name: "Zip",
    unit: "pcs",
  });
  const p = create("raw-material", [
    { stockId: raw.id, quantity: 10, unitPrice: 10 },
  ]);
  run("purchase-update", {
    id: p.id,
    category: "raw-material",
    supplierId: p.supplierId,
    dueDate: date,
    lines: [
      { stockId: raw.id, quantity: 8, unitPrice: 10 },
      { stockId: raw2.id, quantity: 3, unitPrice: 5 },
    ],
  });
  confirm(p);
  assert.throws(() => run("purchase-update", { id: p.id }), { status: 409 });
  const repo = memoryRepository(s),
    before = await repo.read();
  await assert.rejects(
    repo.mutate((x) =>
      execute(x, "purchase-receive", {
        id: p.id,
        reference: "BAD",
        date,
        lines: [
          { lineId: p.lines[0].id, quantity: 2 },
          { lineId: p.lines[1].id, quantity: 4 },
        ],
      }),
    ),
    { status: 409 },
  );
  assert.deepEqual(await repo.read(), before);
  run("purchase-cancel", { id: p.id });
  assert.equal(p.status, "cancelled");
});
test("purchase documents are exact, private notes excluded and references bound to purchase", () => {
  const { s, raw, create, confirm, receive, pay } = fixture();
  const p = create("raw-material", [
    { stockId: raw.id, quantity: 10, unitPrice: 50 },
  ]);
  const draft = buildPurchaseDocument(s, p.id, "purchase-order");
  assert.equal(draft.title, "Purchase order draft");
  assert.match(draft.notice, /DRAFT/);
  confirm(p);
  const a = receive(p, 3, "REC1"),
    b = receive(p, 7, "REC2"),
    payment = pay(p, "123", "PAY1");
  assert.equal(
    buildPurchaseDocument(s, p.id, "purchase-receipt", a.id).lines[0].quantity,
    3,
  );
  assert.equal(
    buildPurchaseDocument(s, p.id, "purchase-receipt", b.id).lines[0].quantity,
    7,
  );
  const doc = buildPurchaseDocument(s, p.id, "supplier-payment", payment.id);
  assert.equal(doc.receipt.amountCents, 12300);
  assert.equal(doc.totals.outstandingCents, 37700);
  assert.equal(doc.partyLabel, "Supplier");
  assert.equal(purchaseDocumentOptions(s, p.id).length, 4);
  assert.ok(!JSON.stringify(doc).includes("PRIVATE"));
  const p2 = create("raw-material", [
    { stockId: raw.id, quantity: 1, unitPrice: 1 },
  ]);
  assert.throws(
    () => buildPurchaseDocument(s, p2.id, "purchase-receipt", a.id),
    { status: 404 },
  );
});
test("purchase staff restrictions and legacy state projection", () => {
  const { s, raw, create, run } = fixture();
  const p = create("raw-material", [
    { stockId: raw.id, quantity: 1, unitPrice: 100 },
  ]);
  assert.throws(() => run("purchase-confirm", { id: p.id }, "production"), {
    status: 403,
  });
  const staff = projectState(s, "production");
  for (const k of [
    "purchases",
    "purchaseReceipts",
    "supplierPayments",
    "supplierBalances",
  ])
    assert.equal(staff[k], undefined);
  assert.equal(staff.summary.purchasing, undefined);
});
const portFree = () =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
const key = () => randomBytes(32).toString("hex");
test("purchase HTTP: origin, CSRF, owner-only, receipt state and documents", async (t) => {
  const port = await portFree(),
    origin = "http://127.0.0.1:" + port,
    owner = key(),
    staff = key();
  const server = spawn(process.execPath, ["app.js"], {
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
  t.after(() => server.kill("SIGTERM"));
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(origin + "/api/health")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  const base = "/api/admin/operations";
  const req = async (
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
    const r = await fetch(origin + path, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: r.status,
      data: await r.json(),
      cookie: r.headers.get("set-cookie"),
      cache: r.headers.get("cache-control"),
    };
  };
  async function login(k) {
    const r = await req("/api/admin/login", {
      method: "POST",
      body: { key: k },
    });
    assert.equal(r.status, 200);
    return { cookie: r.cookie.split(";")[0], csrf: r.data.csrf };
  }
  const a = await login(owner),
    b = await login(staff);
  const act = (action, body, who = a) =>
    req(base + "/actions/" + action, { method: "POST", body, ...who });
  const s = (await req(base + "/state", a)).data,
    raw = s.stock.find((x) => x.kind === "raw"),
    supplier = s.suppliers.find((x) => ["material", "both"].includes(x.type));
  const body = {
    category: "raw-material",
    supplierId: supplier.id,
    dueDate: date,
    lines: [{ stockId: raw.id, quantity: 3, unitPrice: 10 }],
  };
  assert.equal((await act("purchase-create", body, b)).status, 403);
  assert.equal(
    (await act("purchase-create", body, { cookie: a.cookie })).status,
    403,
  );
  assert.equal(
    (
      await act("purchase-create", body, {
        ...a,
        requestOrigin: "https://wrong.invalid",
      })
    ).status,
    403,
  );
  const created = await act("purchase-create", body);
  assert.equal(created.status, 200);
  const id = created.data.id;
  assert.equal((await act("purchase-confirm", { id })).status, 200);
  const p = (await req(base + "/state", a)).data.purchases.find(
    (p) => p.id === id,
  );
  const receipt = await act("purchase-receive", {
    id,
    reference: "HTTP-REC",
    date,
    lines: [{ lineId: p.lines[0].id, quantity: 2 }],
  });
  assert.equal(receipt.status, 200);
  const docs = base + "/documents/purchases/" + id;
  assert.equal((await req(docs, b)).status, 403);
  assert.equal((await req(docs)).status, 401);
  const doc = await req(docs + "/purchase-receipt?ref=" + receipt.data.id, a);
  assert.equal(doc.status, 200);
  assert.equal(doc.cache, "no-store");
  assert.equal(doc.data.lines[0].quantity, 2);
  const staffState = (await req(base + "/state", b)).data;
  assert.equal(staffState.purchases, undefined);
});
