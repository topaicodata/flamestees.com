import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { emptyState, execute, projectState } from "../operations/engine.js";
import { inventoryValuation, jobCostReview } from "../operations/costing.js";
import { buildFinancialReport, businessDay } from "../operations/finance.js";
const today = businessDay(),
  report = (s, from = today, to = today, group = "day") =>
    buildFinancialReport(s, { from, to, group });
function fixture() {
  const s = emptyState(),
    run = (a, b, role = "owner") => execute(s, a, b, role);
  const customer = run("customer-create", { name: "Sample buyer" });
  const supplier = run("supplier-create", {
    name: "Sample supplier",
    type: "both",
  });
  const product = run("product-create", {
    sku: "FIN-TEE",
    name: "Sample tee",
    price: 500,
  });
  const raw = run("material-create", {
    code: "FIN-FAB",
    name: "Fabric",
    unit: "m",
  });
  const finished = s.stock.find((x) => x.productId === product.id);
  const adjust = (item, quantity, ref, unitCost, direction = "in") =>
    run("stock-adjust", {
      stockId: item.id,
      direction,
      quantity,
      reference: ref,
      notes: "Test count",
      ...(unitCost !== undefined ? { unitCost } : {}),
    });
  const opening = (item, unitCost) =>
    run("stock-opening-cost", {
      stockId: item.id,
      expectedQuantity: item.quantity,
      unitCost,
      note: "Verified opening count",
    });
  const purchase = (category, lines) => {
    const p = run("purchase-create", {
      category,
      supplierId: supplier.id,
      dueDate: today,
      lines,
    });
    run("purchase-confirm", { id: p.id });
    return p;
  };
  const receive = (p, quantity, reference) =>
    run("purchase-receive", {
      id: p.id,
      date: today,
      reference,
      lines: [{ lineId: p.lines[0].id, quantity }],
    });
  const order = (quantity, unitPrice = 500) => {
    const o = run("quote-create", {
      customerId: customer.id,
      salesType: "retail",
      source: "walk-in",
      dueDate: today,
      lines: [{ productId: product.id, quantity, unitPrice }],
    });
    run("order-confirm", { id: o.id });
    return o;
  };
  const deliver = (o, quantity, reference) =>
    run("order-deliver", {
      id: o.id,
      reference,
      lines: [{ lineId: o.lines[0].id, quantity }],
    });
  function job(manufacturing = "in-house") {
    const j = run("job-create", {
      productId: product.id,
      manufacturing,
      ...(manufacturing === "outsourced" ? { supplierId: supplier.id } : {}),
      quantity: 10,
      dueDate: today,
      allocations: [],
    });
    for (const stage of manufacturing === "in-house"
      ? ["cutting", "stitching", "finishing"]
      : ["outsourced"])
      run("job-stage", { id: j.id, stage });
    return j;
  }
  const qc = (j, accepted = 8) => {
    run("job-stage", { id: j.id, stage: "qc" });
    run("job-qc", { id: j.id, accepted, rejected: 10 - accepted, rework: 0 });
  };
  const approve = (j, extra = {}) =>
    run("job-cost-approve", {
      id: j.id,
      basis: "Verified costs, no duplication",
      reviewed: true,
      ...extra,
    });
  const expense = (j, amount, reference, category = "labour") =>
    run("expense-create", {
      jobId: j?.id || "",
      category,
      amount,
      reference,
      date: today,
    });
  return {
    s,
    run,
    raw,
    finished,
    product,
    adjust,
    opening,
    purchase,
    receive,
    order,
    deliver,
    job,
    qc,
    approve,
    expense,
  };
}
test("opening cost: legacy and unknown stock, explicit valuation only, no rewrite, staff rejected", () => {
  const { s, run, raw, adjust, opening } = fixture();
  const move = adjust(raw, "2.5", "UNPRICED");
  assert.equal(move.costCents, null);
  assert.equal(inventoryValuation(raw).valueCents, null);
  assert.throws(
    () =>
      run("stock-opening-cost", {
        stockId: raw.id,
        expectedQuantity: 1,
        unitCost: 10,
        note: "Test",
      }),
    { status: 409 },
  );
  assert.throws(
    () =>
      run(
        "stock-opening-cost",
        { stockId: raw.id, expectedQuantity: 2.5, unitCost: 10, note: "Test" },
        "production",
      ),
    { status: 403 },
  );
  opening(raw, "12.34");
  assert.equal(raw.costValueCents, 3085);
  assert.equal(move.costCents, null);
  assert.equal(s.valuationEntries.length, 1);
  assert.throws(() => opening(raw, 1), { status: 409 });
  const staff = projectState(s, "production");
  assert.equal(staff.costing, undefined);
  assert.equal(staff.stock[0].costValueCents, undefined);
});
test("weighted average purchases, fractional rounding, cost preservation on full depletion", () => {
  const { s, raw, purchase, receive, adjust, opening } = fixture();
  adjust(raw, 10, "OPEN");
  opening(raw, 100);
  const p = purchase("raw-material", [
    { stockId: raw.id, quantity: 10, unitPrice: 200 },
  ]);
  receive(p, 10, "RECEIVE");
  assert.equal(raw.costValueCents, 300000);
  assert.equal(inventoryValuation(raw).averageUnitCents, 15000);
  const a = adjust(raw, "0.333", "OUT1", undefined, "out"),
    b = adjust(raw, "19.667", "OUT2", undefined, "out");
  assert.equal(a.costCents + b.costCents, 300000);
  assert.equal(raw.quantity, 0);
  assert.equal(raw.costValueCents, 0);
  const p2 = purchase("raw-material", [
    { stockId: raw.id, quantity: "1.005", unitPrice: 1 },
  ]);
  receive(p2, "0.335", "R1");
  receive(p2, "0.335", "R2");
  receive(p2, "0.335", "R3");
  assert.equal(raw.costValueCents, 101);
  const o = adjust(raw, "1.005", "OUT3", undefined, "out");
  assert.equal(o.costCents, 101);
});
test("unknown mixed stock remains unknown, zero depletion resets, confirmed manual zero cost supported", () => {
  const { raw, adjust, opening } = fixture();
  adjust(raw, 2, "ONE", 5);
  adjust(raw, 1, "TWO");
  assert.equal(raw.costValueCents, null);
  const out = adjust(raw, 3, "THREE", undefined, "out");
  assert.equal(out.costCents, null);
  assert.equal(raw.costValueCents, 0);
  adjust(raw, 2, "NEW");
  opening(raw, 0);
  assert.equal(raw.costValueCents, 0);
});
test("delivery COGS is immutable; customer advance is cash but not sales; current balances", () => {
  const { s, run, finished, purchase, receive, order, deliver } = fixture();
  const p = purchase("finished-product", [
    { stockId: finished.id, quantity: 10, unitPrice: 100 },
  ]);
  receive(p, 10, "STOCK");
  const o = order(5, 200);
  run("payment-create", {
    orderId: o.id,
    amount: 500,
    method: "cash",
    reference: "ADV",
    date: today,
  });
  assert.equal(report(s).summary.revenueCents, 0);
  assert.equal(report(s).summary.customerCashCents, 50000);
  deliver(o, 2, "DEL1");
  let r = report(s);
  assert.equal(r.summary.revenueCents, 40000);
  assert.equal(r.summary.cogsCents, 20000);
  assert.equal(r.summary.grossProfitCents, 20000);
  assert.equal(r.balances.customerAdvancesCents, 10000);
  const p2 = purchase("finished-product", [
    { stockId: finished.id, quantity: 8, unitPrice: 300 },
  ]);
  receive(p2, 8, "STOCK2");
  deliver(o, 3, "DEL2");
  r = report(s);
  assert.equal(r.summary.revenueCents, 100000);
  assert.equal(r.summary.cogsCents, 80000);
  assert.equal(r.summary.grossProfitCents, 20000);
  assert.equal(
    s.movements.find((m) => m.reference === "DEL1").costCents,
    20000,
  );
  assert.equal(r.balances.receivableCents, 50000);
  assert.equal(r.products[0].grossProfitCents, 20000);
  assert.equal(r.orders[0].grossProfitCents, 20000);
});
test("unknown delivery suppresses overall profit and subsequent opening valuation never rewrites it", () => {
  const { s, finished, adjust, opening, order, deliver } = fixture();
  adjust(finished, 4, "OLD");
  const o = order(3);
  deliver(o, 1, "UNKNOWN");
  opening(finished, 100);
  deliver(o, 2, "KNOWN");
  const r = report(s);
  assert.equal(r.summary.revenueCents, 150000);
  assert.equal(r.summary.cogsCents, null);
  assert.equal(r.summary.grossProfitCents, null);
  assert.equal(r.summary.operatingEstimateCents, null);
  assert.equal(r.summary.knownCogsCents, 20000);
  assert.equal(r.summary.unknownCostLines, 1);
  assert.equal(r.summary.knownSubsetGrossCents, 80000);
});
test("approved production cost: material issue, labour, overhead, accepted services, late cost and COGS", () => {
  const {
    s,
    run,
    raw,
    finished,
    adjust,
    job,
    qc,
    approve,
    expense,
    purchase,
    receive,
    order,
    deliver,
  } = fixture();
  adjust(raw, 20, "FAB", 10);
  const j = job("outsourced");
  run("material-issue", {
    jobId: j.id,
    stockId: raw.id,
    quantity: 5,
    reference: "ISSUE",
  });
  expense(j, 100, "LABOUR");
  expense(j, 50, "OVERHEAD", "overhead");
  const po = purchase("outsourced-service", [
    {
      jobId: j.id,
      description: "Stitch",
      unit: "pcs",
      quantity: 10,
      unitPrice: 20,
    },
  ]);
  qc(j, 8);
  assert.throws(() => approve(j), { status: 409 });
  receive(po, 10, "SVC");
  approve(j);
  assert.equal(j.costApproval.totalCents, 40000);
  run("job-stage", { id: j.id, stage: "completed" }, "production");
  assert.equal(j.costSnapshot.totalCents, 40000);
  assert.equal(finished.quantity, 8);
  assert.equal(finished.costValueCents, 40000);
  expense(j, 30, "LATE");
  assert.equal(j.costSnapshot.totalCents, 40000);
  const o = order(4, 100);
  deliver(o, 4, "SALE");
  const r = report(s);
  assert.equal(r.summary.grossProfitCents, 20000);
  assert.equal(r.summary.periodExpenseCents, 3000);
  assert.equal(r.summary.operatingEstimateCents, 17000);
  assert.equal(r.summary.manualCashCents, 18000);
  assert.equal(
    r.inventory.items.find((i) => i.stockId === finished.id).valueCents,
    20000,
  );
});
test("approval staleness, historical material issue cost, unreviewed completion and zero accepted loss", () => {
  const { s, run, raw, adjust, job, qc, approve, expense, finished } =
    fixture();
  adjust(raw, 10, "UNKNOWN");
  const j = job();
  run("material-issue", {
    jobId: j.id,
    stockId: raw.id,
    quantity: 1,
    reference: "PRE",
  });
  qc(j, 10);
  assert.throws(() => approve(j), { status: 400 });
  approve(j, { historicalIssueCost: 30 });
  assert.equal(j.costApproval.totalCents, 3000);
  expense(j, 10, "AFTER");
  assert.equal(jobCostReview(s, j).approved, false);
  run("job-stage", { id: j.id, stage: "completed" });
  assert.equal(j.costSnapshot.totalCents, null);
  assert.equal(finished.costValueCents, null);
  const j2 = job();
  expense(j2, 20, "WASTE");
  qc(j2, 0);
  approve(j2);
  run("job-stage", { id: j2.id, stage: "completed" });
  assert.equal(j2.costSnapshot.totalCents, 2000);
  assert.equal(report(s).summary.productionLossCents, 2000);
  assert.equal(report(s).summary.operatingEstimateCents, null);
});
test("period filtering and cash vs supplier payable, dates and loss classification", () => {
  const { s, run, raw, adjust, purchase, receive } = fixture();
  adjust(raw, 2, "OPEN", 10);
  adjust(raw, 1, "LOSS", undefined, "out");
  const p = purchase("raw-material", [
    { stockId: raw.id, quantity: 10, unitPrice: 50 },
  ]);
  receive(p, 2, "RECEIPT");
  run("purchase-pay", {
    id: p.id,
    amount: 150,
    reference: "SUPADV",
    date: today,
    method: "bank",
  });
  run("expense-create", {
    amount: 20,
    category: "overhead",
    reference: "RENT",
    date: "2000-01-01",
  });
  let r = report(s);
  assert.equal(r.summary.inventoryLossCents, 1000);
  assert.equal(r.summary.supplierCashCents, 15000);
  assert.equal(r.balances.supplierAdvancesCents, 5000);
  assert.equal(r.summary.netCashCents, -15000);
  assert.equal(r.summary.operatingEstimateCents, -1000);
  r = report(s, "2000-01-01", "2000-01-31", "month");
  assert.equal(r.summary.manualCashCents, 2000);
  assert.equal(r.periods[0].period, "2000-01");
  assert.equal(r.summary.operatingEstimateCents, -2000);
  assert.throws(() => report(s, "2024-02-30", "2024-03-01"), { status: 400 });
  assert.throws(() => report(s, today, today, "bad"), { status: 400 });
  assert.equal(businessDay("2026-12-26T20:00:00Z"), "2026-12-27");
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
const key = () => randomBytes(32).toString("hex");
test("financial HTTP: report owner-only, no-cache, protected opening cost and invalid ranges", async (t) => {
  const port = await freePort(),
    origin = "http://127.0.0.1:" + port,
    owner = key(),
    staff = key();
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
      SESSION_SECRET: key(),
      HIMALAYATRAIL_URL: "",
    },
    stdio: "ignore",
  });
  t.after(() => child.kill("SIGTERM"));
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(origin + "/api/health")).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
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
    const res = await fetch(origin + path, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: res.status,
      data: await res.json(),
      cookie: res.headers.get("set-cookie"),
      cache: res.headers.get("cache-control"),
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
    b = await login(staff),
    base = "/api/admin/operations",
    url = base + "/finance/report?from=" + today + "&to=" + today;
  assert.equal((await req(url)).status, 401);
  assert.equal((await req(url, b)).status, 403);
  const r = await req(url, a);
  assert.equal(r.status, 200);
  assert.equal(r.cache, "no-store");
  assert.equal(r.data.demo, true);
  const raw = (await req(base + "/state", a)).data.stock.find(
      (i) => i.kind === "raw",
    ),
    body = {
      stockId: raw.id,
      expectedQuantity: raw.quantity,
      unitCost: "10",
      note: "Verified sample count",
    };
  const path = base + "/actions/stock-opening-cost";
  const act = (who) => req(path, { method: "POST", body, ...who });
  assert.equal((await act(b)).status, 403);
  assert.equal((await act({ cookie: a.cookie })).status, 403);
  assert.equal(
    (await act({ ...a, requestOrigin: "https://wrong.invalid" })).status,
    403,
  );
  assert.equal((await act(a)).status, 200);
  assert.equal(
    (await req(url, a)).data.inventory.items.find((i) => i.stockId === raw.id)
      .averageUnitCents,
    1000,
  );
  assert.equal(
    (await req(base + "/finance/report?from=garbage&to=" + today, a)).status,
    400,
  );
  assert.equal((await req(base + "/state", b)).data.costing, undefined);
});
