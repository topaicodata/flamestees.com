import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { emptyState, execute } from "../operations/engine.js";
import {
  buildDocument,
  companyProfile,
  updateCompanyProfile,
  documentOptions,
  documentCatalogue,
} from "../operations/documents.js";

function fixture() {
  const s = emptyState(),
    run = (a, b) => execute(s, a, b, "owner");
  const customer = run("customer-create", {
    name: "Sample customer",
    company: "Sample store",
    email: "sample@example.invalid",
    notes: "Private notes not printed",
  });
  const p = run("product-create", {
    sku: "DOC-TEE",
    name: "Trail tee",
    size: "M",
    color: "Black",
    price: "125.50",
  });
  const o = run("quote-create", {
    customerId: customer.id,
    salesType: "bulk",
    source: "walk-in",
    dueDate: "2028-01-01",
    notes: "Private internal cost note",
    lines: [{ productId: p.id, quantity: 4, unitPrice: "125.50" }],
  });
  return { s, run, customer, p, o };
}
test("documents: quote uses persisted integer-paise prices and omits operational details", () => {
  const { s, run, o, p } = fixture();
  run("product-update", { id: p.id, name: "Renamed item", price: "999" });
  const d = buildDocument(s, o.id, "quotation");
  assert.equal(d.title, "Quotation");
  assert.equal(d.lines[0].name, "Trail tee");
  assert.equal(d.lines[0].unitPriceCents, 12550);
  assert.equal(d.totals.totalCents, 50200);
  assert.equal(d.totals.paidCents, undefined);
  assert.equal(d.demo, true);
  assert.ok(!JSON.stringify(d).includes("Private"));
  assert.throws(() => buildDocument(s, o.id, "sales-order"), { status: 409 });
  assert.throws(() => buildDocument(s, o.id, "payment-receipt", "invalid"), {
    status: 409,
  });
  run("order-confirm", { id: o.id });
  const confirmed = buildDocument(s, o.id, "sales-order");
  assert.equal(confirmed.totals.outstandingCents, 50200);
  assert.match(
    buildDocument(s, o.id, "invoice-draft").notice,
    /NOT A TAX INVOICE/,
  );
});
test("documents: separate dispatches reconstruct exact quantities and receipts use the correct payment", () => {
  const { s, run, o, p } = fixture();
  run("order-confirm", { id: o.id });
  run("stock-adjust", {
    stockId: s.stock.find((x) => x.productId === p.id).id,
    direction: "in",
    quantity: 4,
    reference: "DOC-STOCK",
    notes: "Test only",
  });
  run("order-deliver", {
    id: o.id,
    reference: "SHIP-ONE",
    lines: [{ lineId: o.lines[0].id, quantity: 1 }],
  });
  run("order-deliver", {
    id: o.id,
    reference: "SHIP-TWO",
    lines: [{ lineId: o.lines[0].id, quantity: 3 }],
  });
  const p1 = run("payment-create", {
    orderId: o.id,
    amount: "100",
    method: "cash",
    reference: "PAY-ONE",
    date: "2028-01-01",
  });
  const p2 = run("payment-create", {
    orderId: o.id,
    amount: "402",
    method: "bank",
    reference: "PAY-TWO",
    date: "2028-01-02",
  });
  const d1 = buildDocument(s, o.id, "delivery-note", "SHIP-ONE");
  const d2 = buildDocument(s, o.id, "delivery-note", "SHIP-TWO");
  assert.equal(d1.deliveredUnits, 1);
  assert.equal(d2.lines[0].quantity, 3);
  assert.equal(d1.lines[0].unitPriceCents, undefined);
  const receipt = buildDocument(s, o.id, "payment-receipt", p1.id);
  assert.equal(receipt.receipt.amountCents, 10000);
  assert.equal(receipt.reference, "PAY-ONE");
  assert.equal(receipt.totals.outstandingCents, 0);
  assert.equal(
    buildDocument(s, o.id, "payment-receipt", p2.id).receipt.amountCents,
    40200,
  );
  assert.equal(documentOptions(s, o.id).length, 7);
  assert.throws(() => buildDocument(s, o.id, "delivery-note", "UNRELATED"), {
    status: 404,
  });
  assert.throws(() => buildDocument(s, o.id, "payment-receipt", "UNRELATED"), {
    status: 404,
  });
  const { o: unused } = fixture();
  assert.throws(() => buildDocument(s, unused.id, "quotation"), {
    status: 404,
  });
});
test("documents: profile is backward compatible and validated; cancelled orders cannot print", () => {
  const { s, o, run } = fixture();
  assert.equal(companyProfile(s).name, "B I S Nepal");
  assert.throws(
    () => updateCompanyProfile(s, { name: "", logoMode: "local" }),
    { status: 400 },
  );
  assert.throws(
    () =>
      updateCompanyProfile(s, {
        name: "Company",
        logoMode: "https://example.invalid/logo",
      }),
    { status: 400 },
  );
  assert.throws(
    () => updateCompanyProfile(s, { name: "Company", email: "not-an-email" }),
    { status: 400 },
  );
  updateCompanyProfile(s, {
    name: "Sample B I S",
    address: "Fictitious address",
    email: "bis@example.invalid",
    phone: "+977 0000",
    logoMode: "wordmark",
  });
  assert.equal(s.audit.at(-1).action, "company-profile-update");
  assert.equal(
    buildDocument(s, o.id, "quotation").profile.name,
    "Sample B I S",
  );
  assert.equal(documentCatalogue(s).orders[0].number, o.number);
  run("order-cancel", { id: o.id });
  assert.deepEqual(documentOptions(s, o.id), []);
  assert.throws(() => buildDocument(s, o.id, "quotation"), { status: 409 });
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
test("documents HTTP: owner only, CSRF-protected profile, no-store, real quote and receipt", async (t) => {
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
  const base = "/api/admin/operations",
    docs = base + "/documents";
  assert.equal((await req(docs)).status, 401);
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
  assert.equal((await req(docs, b)).status, 403);
  assert.equal(
    (
      await req(docs + "/profile", {
        method: "PUT",
        body: { name: "No" },
        ...b,
      })
    ).status,
    403,
  );
  const catalogue = await req(docs, a);
  assert.equal(catalogue.status, 200);
  assert.equal(catalogue.cache, "no-store");
  const order = catalogue.data.orders[0];
  assert.ok(order.id);
  assert.equal(
    (await req(docs + "/" + order.id + "/quotation", b)).status,
    403,
  );
  assert.equal(
    (
      await req(docs + "/profile", {
        method: "PUT",
        body: { name: "No token" },
        cookie: a.cookie,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await req(docs + "/profile", {
        method: "PUT",
        body: { name: "Wrong origin" },
        ...a,
        requestOrigin: "http://evil.invalid",
      })
    ).status,
    403,
  );
  const profile = await req(docs + "/profile", {
    method: "PUT",
    body: { name: "Testing Company", address: "Demo", logoMode: "wordmark" },
    ...a,
  });
  assert.equal(profile.status, 200);
  const quote = await req(docs + "/" + order.id + "/quotation", a);
  assert.equal(quote.status, 200);
  assert.equal(quote.data.profile.name, "Testing Company");
  assert.equal(quote.data.demo, true);
  const options = await req(docs + "/" + order.id, a);
  assert.ok(options.data.options.some((o) => o.type === "invoice-draft"));
  const state = (await req(base + "/state", a)).data;
  const payment = state.payments[0];
  const receipt = await req(
    docs + "/" + payment.orderId + "/payment-receipt?ref=" + payment.id,
    a,
  );
  assert.equal(receipt.status, 200);
  assert.equal(receipt.data.receipt.amountCents, payment.amountCents);
  assert.equal(
    (await req(docs + "/" + order.id + "/payment-receipt?ref=bogus", a)).status,
    404,
  );
  assert.equal((await fetch(origin + "/documents.html")).status, 200);
  assert.equal((await fetch(origin + "/js/documents.js")).status, 200);
});
