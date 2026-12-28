import test from "node:test";
import assert from "node:assert/strict";
import {
  execute,
  emptyState,
  projectState,
  summarize,
  money,
} from "../operations/engine.js";
import { makeDemoState } from "../operations/demoData.js";
import { memoryRepository } from "../operations/repository.js";
import { getConfig } from "../app/productionConfig.js";
const due = "2028-05-10";
function fixture(s = emptyState()) {
  const run = (a, b, actor = "owner") => execute(s, a, b, actor);
  const c = run("customer-create", {
    name: "Test customer",
    email: "test@example.invalid",
    phone: "",
  });
  const p = run("product-create", {
    sku: "TEST-M",
    name: "Test tee",
    size: "M",
    price: "100.50",
  });
  const v = run("supplier-create", { name: "Test vendor", type: "both" });
  const raw = run("material-create", {
    code: "RAW-1",
    name: "Test fabric",
    unit: "m",
    reorderLevel: 5,
  });
  const fg = s.stock.find((x) => x.productId === p.id);
  const quote = (quantity = 10, type = "bulk") =>
    run("quote-create", {
      customerId: c.id,
      salesType: type,
      source: "phone",
      dueDate: due,
      lines: [{ productId: p.id, quantity, unitPrice: "100.50" }],
    });
  return { s, run, c, p, v, raw, fg, quote };
}
test("all sale types and decimal quotes; quote edit snapshots SKU and price", () => {
  const { s, run, p, c, quote } = fixture();
  for (const type of ["retail", "wholesale", "bulk"])
    assert.equal(quote(3, type).totalCents, 30150);
  const o = s.orders[0];
  run("quote-update", {
    id: o.id,
    customerId: c.id,
    salesType: "retail",
    source: "walk-in",
    dueDate: due,
    lines: [{ productId: p.id, quantity: 2, unitPrice: "99.99" }],
  });
  assert.equal(o.totalCents, 19998);
  run("order-confirm", { id: o.id });
  assert.throws(() => run("quote-update", { id: o.id }), /Only quotations/);
  assert.throws(() => run("order-confirm", { id: o.id }), /Only a quotation/);
  assert.equal(money("123.45"), 12345);
  assert.throws(() => money("1.001"), /Invalid/);
});
test("in-house job allocates between two orders, QC and stock receipt, partial and final delivery", () => {
  const { s, run, p, fg, raw, quote } = fixture();
  const o = quote(4),
    o2 = quote(6);
  for (const t of [o, o2]) run("order-confirm", { id: t.id });
  run("stock-adjust", {
    stockId: raw.id,
    direction: "in",
    quantity: 20,
    reference: "OPEN-RAW",
    notes: "test",
  });
  const job = run("job-create", {
    productId: p.id,
    quantity: 12,
    manufacturing: "in-house",
    dueDate: due,
    allocations: [
      { orderId: o.id, lineId: o.lines[0].id, quantity: 4 },
      { orderId: o2.id, lineId: o2.lines[0].id, quantity: 6 },
    ],
  });
  assert.throws(
    () =>
      run("job-create", {
        productId: p.id,
        quantity: 5,
        manufacturing: "in-house",
        dueDate: due,
        allocations: [{ orderId: o.id, lineId: o.lines[0].id, quantity: 1 }],
      }),
    /unallocated/,
  );
  assert.throws(
    () => run("job-stage", { id: job.id, stage: "finishing" }),
    /Invalid production/,
  );
  run(
    "material-issue",
    { jobId: job.id, stockId: raw.id, quantity: 11, reference: "ISSUE-1" },
    "production",
  );
  assert.equal(raw.quantity, 9);
  for (const stage of ["cutting", "stitching", "finishing", "qc"])
    run("job-stage", { id: job.id, stage }, "production");
  assert.throws(
    () => run("job-stage", { id: job.id, stage: "completed" }),
    /QC/,
  );
  assert.throws(
    () => run("job-qc", { id: job.id, accepted: 12, rejected: 2, rework: 0 }),
    /total/,
  );
  run(
    "job-qc",
    { id: job.id, accepted: 10, rejected: 1, rework: 1 },
    "production",
  );
  assert.throws(
    () => run("job-stage", { id: job.id, stage: "completed" }),
    /zero rework/,
  );
  run(
    "job-qc",
    { id: job.id, accepted: 11, rejected: 1, rework: 0 },
    "production",
  );
  run("job-stage", { id: job.id, stage: "completed" }, "production");
  assert.equal(fg.quantity, 11);
  assert.throws(
    () => run("job-stage", { id: job.id, stage: "completed" }),
    /closed/,
  );
  assert.equal(fg.quantity, 11);
  run("order-deliver", {
    id: o.id,
    reference: "SHIP1",
    lines: [{ lineId: o.lines[0].id, quantity: 2 }],
  });
  assert.equal(o.status, "confirmed");
  assert.throws(
    () =>
      run("order-deliver", {
        id: o.id,
        reference: "SHIP1",
        lines: [{ lineId: o.lines[0].id, quantity: 1 }],
      }),
    /already used/,
  );
  run("order-deliver", {
    id: o.id,
    reference: "SHIP2",
    lines: [{ lineId: o.lines[0].id, quantity: 2 }],
  });
  assert.equal(o.status, "delivered");
  assert.equal(fg.quantity, 7);
  run("order-deliver", {
    id: o2.id,
    reference: "SHIP3",
    lines: [{ lineId: o2.lines[0].id, quantity: 6 }],
  });
  assert.equal(fg.quantity, 1);
  assert.equal(o2.status, "delivered");
  assert.equal(
    s.movements.filter((m) => m.reason === "production receipt").length,
    1,
  );
});
test("outsourced stage and multi-job allocation; direct stock delivery", () => {
  const { s, run, p, v, fg, quote } = fixture();
  const o = quote(8);
  run("order-confirm", { id: o.id });
  for (const q of [3, 5]) {
    const job = run("job-create", {
      productId: p.id,
      quantity: q,
      manufacturing: "outsourced",
      supplierId: v.id,
      dueDate: due,
      allocations: [{ orderId: o.id, lineId: o.lines[0].id, quantity: q }],
    });
    assert.throws(
      () => run("job-stage", { id: job.id, stage: "cutting" }),
      /transition/,
    );
    run("job-stage", { id: job.id, stage: "outsourced" });
    run("job-stage", { id: job.id, stage: "qc" });
    run("job-qc", { id: job.id, accepted: q, rejected: 0, rework: 0 });
    run("job-stage", { id: job.id, stage: "completed" });
  }
  assert.equal(fg.quantity, 8);
  run("order-deliver", {
    id: o.id,
    reference: "OUT-SHIP",
    lines: [{ lineId: o.lines[0].id, quantity: 8 }],
  });
  assert.equal(fg.quantity, 0);
  const direct = quote(2, "retail");
  run("order-confirm", { id: direct.id });
  run("stock-adjust", {
    stockId: fg.id,
    direction: "in",
    quantity: 2,
    reference: "OPEN-FG",
    notes: "opening stock",
  });
  run("order-deliver", {
    id: direct.id,
    reference: "DIRECT-SHIP",
    lines: [{ lineId: direct.lines[0].id, quantity: 2 }],
  });
  assert.equal(direct.status, "delivered");
  assert.throws(() => run("order-cancel", { id: direct.id }), /resolve/);
});
test("payments, expense reference uniqueness, cancellation guards, reporting", () => {
  const { s, run, quote } = fixture();
  const o = quote(2);
  run("order-confirm", { id: o.id });
  const data = {
    orderId: o.id,
    amount: "100",
    method: "bank",
    reference: "R1",
    date: due,
  };
  run("payment-create", data);
  assert.throws(() => run("payment-create", data), /already exists/);
  assert.throws(
    () => run("payment-create", { ...data, reference: "R2", amount: "101.01" }),
    /exceeds/,
  );
  run("payment-create", { ...data, reference: "R2", amount: "101" });
  run("expense-create", {
    orderId: o.id,
    amount: "50.50",
    category: "material",
    reference: "E1",
    date: due,
  });
  assert.equal(summarize(s).outstandingCents, 0);
  assert.equal(summarize(s).recordedCashDifferenceCents, 15050);
  assert.equal(projectState(s, "owner").orders[0].directExpensesCents, 5050);
  assert.throws(() => run("order-cancel", { id: o.id }), /resolve/);
});
test("staff sees no customers, prices or finance; owner-only actions rejected", () => {
  const s = makeDemoState();
  const staff = projectState(s, "production");
  for (const key of [
    "customers",
    "orders",
    "payments",
    "expenses",
    "audit",
    "movements",
  ])
    assert.equal(staff[key], undefined);
  assert.equal(staff.products[0].priceCents, undefined);
  assert.equal(staff.summary.outstandingCents, undefined);
  assert.equal(staff.jobs[0].recordedCostCents, undefined);
  assert.throws(
    () => execute(s, "payment-create", {}, "production"),
    /Owner permission/,
  );
});
test("rejected stock transaction is rolled back; demo input validation", async () => {
  const f = fixture();
  const o = f.quote(2);
  f.run("order-confirm", { id: o.id });
  const repo = memoryRepository(f.s);
  await assert.rejects(
    repo.mutate((s) =>
      execute(s, "order-deliver", {
        id: o.id,
        reference: "X",
        lines: [{ lineId: o.lines[0].id, quantity: 2 }],
      }),
    ),
    /Insufficient stock/,
  );
  const { state, revision } = await repo.read();
  assert.equal(revision, 0);
  assert.equal(state.orders[0].lines[0].delivered, 0);
  assert.equal(state.movements.length, 0);
  assert.throws(
    () =>
      f.run("quote-create", {
        customerId: f.c.id,
        salesType: "bulk",
        source: "phone",
        dueDate: "2027-02-30",
        lines: [{ productId: f.p.id, quantity: 2, unitPrice: "1" }],
      }),
    /Invalid due date/,
  );
  assert.throws(
    () => f.run("customer-create", { name: "x", email: "bad" }),
    /Invalid email/,
  );
});
test("local demo config cannot be production, non-local, or attach a database", () => {
  const base = {
    NODE_ENV: "development",
    APP_MODE: "demo",
    PORT: "3000",
    PUBLIC_ORIGIN: "http://localhost:3000",
    OPERATIONS_DEMO: "1",
    ADMIN_KEY: "a".repeat(40),
    SESSION_SECRET: "b".repeat(64),
    STAFF_KEY: "c".repeat(40),
  };
  assert.equal(getConfig(base).operationsDemo, true);
  assert.throws(
    () =>
      getConfig({
        ...base,
        NODE_ENV: "production",
        PUBLIC_ORIGIN: "https://example.com",
      }),
    /localhost-only/,
  );
  assert.throws(
    () => getConfig({ ...base, PUBLIC_ORIGIN: "http://example.com" }),
    /localhost-only/,
  );
  assert.throws(
    () =>
      getConfig({ ...base, MONGO_URI: "mongodb://localhost/bis_nepal_demo" }),
    /localhost-only/,
  );
  assert.throws(
    () => getConfig({ ...base, STAFF_KEY: base.ADMIN_KEY }),
    /independent/,
  );
});
test("fractional raw quantities are exact at three decimals; finished quantities stay whole", () => {
  const { run, raw, fg, p, quote } = fixture();
  run("stock-adjust", {
    stockId: raw.id,
    direction: "in",
    quantity: "2.125",
    reference: "RAWFRAC",
    notes: "receipt",
  });
  run("stock-adjust", {
    stockId: raw.id,
    direction: "out",
    quantity: "0.125",
    reference: "RAWFRAC2",
    notes: "issue",
  });
  assert.equal(raw.quantity, 2);
  assert.throws(
    () =>
      run("stock-adjust", {
        stockId: fg.id,
        direction: "in",
        quantity: "0.5",
        reference: "NOTINT",
        notes: "invalid",
      }),
    /Invalid/,
  );
  const j = run("job-create", {
    productId: p.id,
    quantity: 2,
    manufacturing: "in-house",
    dueDate: due,
    allocations: [],
  });
  run(
    "material-issue",
    { jobId: j.id, stockId: raw.id, quantity: "0.333", reference: "MATFRAC" },
    "production",
  );
  assert.equal(raw.quantity, 1.667);
  assert.throws(
    () => run("job-stage", { id: j.id, stage: "cancelled" }, "production"),
    /Owner permission/,
  );
});
test("indicative contribution allocates recorded job costs by planned quantities", () => {
  const { s, run, p, quote } = fixture();
  const a = quote(4),
    b = quote(6);
  run("order-confirm", { id: a.id });
  run("order-confirm", { id: b.id });
  const j = run("job-create", {
    productId: p.id,
    quantity: 10,
    manufacturing: "in-house",
    dueDate: due,
    allocations: [
      { orderId: a.id, lineId: a.lines[0].id, quantity: 4 },
      { orderId: b.id, lineId: b.lines[0].id, quantity: 6 },
    ],
  });
  run("expense-create", {
    jobId: j.id,
    amount: "100",
    reference: "JOB-COST",
    category: "labour",
    date: due,
  });
  run("expense-create", {
    orderId: a.id,
    amount: "10",
    reference: "ORDER-COST",
    category: "transport",
    date: due,
  });
  const result = projectState(s, "owner");
  assert.equal(result.orders[0].allocatedJobCostCents, 4000);
  assert.equal(result.orders[1].allocatedJobCostCents, 6000);
  assert.equal(result.orders[0].indicativeContributionCents, 35200);
  assert.throws(
    () => run("job-stage", { id: j.id, stage: "cancelled" }),
    /recorded expenses/,
  );
});
