import { emptyState, execute } from "./engine.js";
export function makeDemoState() {
  const s = emptyState();
  const run = (a, b) => execute(s, a, b, "owner");
  const due = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const c = run("customer-create", {
    name: "Demo Retailer",
    company: "Sample Outdoor Store",
    email: "retailer@example.invalid",
    phone: "",
    address: "Fictitious demo address",
  });
  const c2 = run("customer-create", {
    name: "Demo Walk-in",
    email: "walkin@example.invalid",
  });
  const p = run("product-create", {
    sku: "DEMO-TEE-M",
    name: "Demo trail T-shirt",
    size: "M",
    color: "Olive",
    price: "1250",
    catalogueId: "nepal-print-tee",
  });
  const j = run("product-create", {
    sku: "DEMO-JKT-L",
    name: "Demo trekking jacket",
    size: "L",
    color: "Black",
    price: "3500",
  });
  const v = run("supplier-create", {
    name: "Sample Garment Workshop",
    type: "both",
    email: "workshop@example.invalid",
  });
  const fabric = run("material-create", {
    code: "DEMO-FABRIC",
    name: "Demo cotton fabric",
    unit: "m",
    reorderLevel: 25,
  });
  for (const [stockId, quantity, reference] of [
    [fabric.id, 250, "SEED-RAW"],
    [s.stock.find((x) => x.productId === p.id).id, 25, "SEED-TEE"],
    [s.stock.find((x) => x.productId === j.id).id, 8, "SEED-JKT"],
  ]) {
    run("stock-adjust", {
      stockId,
      direction: "in",
      quantity,
      reference,
      notes: "Fictitious opening stock",
    });
  }
  const o = run("quote-create", {
    customerId: c.id,
    salesType: "bulk",
    source: "phone",
    dueDate: due,
    lines: [{ productId: p.id, quantity: 60, unitPrice: "1000" }],
    notes: "Demo bulk order",
  });
  run("order-confirm", { id: o.id });
  run("payment-create", {
    orderId: o.id,
    amount: "15000",
    method: "bank",
    reference: "DEMO-ADV-1",
    date: today,
  });
  const job = run("job-create", {
    productId: p.id,
    quantity: 60,
    manufacturing: "in-house",
    dueDate: due,
    assignee: "Demo team",
    allocations: [{ orderId: o.id, lineId: o.lines[0].id, quantity: 60 }],
  });
  run("material-issue", {
    jobId: job.id,
    stockId: fabric.id,
    quantity: 60,
    reference: "DEMO-ISSUE",
  });
  run("job-stage", { id: job.id, stage: "cutting" });
  const q = run("quote-create", {
    customerId: c2.id,
    salesType: "retail",
    source: "walk-in",
    dueDate: due,
    lines: [{ productId: j.id, quantity: 2, unitPrice: "3500" }],
  });
  run("order-confirm", { id: q.id });
  run("job-create", {
    productId: j.id,
    quantity: 5,
    manufacturing: "outsourced",
    supplierId: v.id,
    dueDate: due,
    allocations: [{ orderId: q.id, lineId: q.lines[0].id, quantity: 2 }],
  });
  run("expense-create", {
    jobId: job.id,
    amount: "5000",
    category: "material",
    reference: "DEMO-COST",
    date: today,
  });
  return s;
}
