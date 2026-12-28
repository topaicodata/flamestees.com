import { canAct } from "./access.js";
import { randomUUID } from "node:crypto";

export const purchaseCategories = [
  "raw-material",
  "finished-product",
  "outsourced-service",
];
const error = (message, status = 400) => {
  const e = new Error(message);
  e.status = status;
  throw e;
};
const sum = (arr, fn) => arr.reduce((t, x) => t + fn(x), 0);
const stamp = (fields) => ({
  id: randomUUID(),
  createdAt: new Date().toISOString(),
  ...fields,
});
const object = (v, label) => {
  if (!v || typeof v !== "object" || Array.isArray(v))
    error("Invalid " + label + ".");
  return v;
};
const text = (v, label, max = 120, required = true) => {
  if (typeof v !== "string" || v.trim().length > max || (required && !v.trim()))
    error("Enter valid " + label + ".");
  return v.trim();
};
const optional = (v, label, max = 120) => text(v ?? "", label, max, false);
const reference = (v) => text(v, "unique reference", 80).toUpperCase();
const date = (v, label) => {
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    v < "2000-01-01" ||
    v > "2100-12-31" ||
    !Number.isFinite(Date.parse(v + "T00:00:00Z")) ||
    new Date(v + "T00:00:00Z").toISOString().slice(0, 10) !== v
  )
    error("Enter valid " + label + ".");
  return v;
};
const find = (arr, id, label) => {
  const x = arr.find((x) => x.id === id);
  if (!x) error(label + " not found.", 404);
  return x;
};
const list = (v, label) => {
  if (!Array.isArray(v) || !v.length || v.length > 40)
    error("Enter 1–40 " + label + ".");
  return v;
};
const choice = (v, values, label) => {
  if (!values.includes(v)) error("Invalid " + label + ".");
  return v;
};
// Quantities are stored as integer thousandths, financial values as integer paisa.
function qty(v, whole = false) {
  const s = String(v);
  if (
    !["string", "number"].includes(typeof v) ||
    !/^\d{1,7}(\.\d{1,3})?$/.test(s)
  )
    error("Invalid quantity (up to 3 decimals).");
  const [a, b = ""] = s.split("."),
    n = Number(a) * 1000 + Number(b.padEnd(3, "0"));
  if (n < 1 || n > 1000000000 || (whole && n % 1000))
    error(
      whole
        ? "Enter a positive whole quantity."
        : "Quantity must be positive and at most 1,000,000.",
    );
  return n;
}
function cents(v, min = 0) {
  if (
    !["string", "number"].includes(typeof v) ||
    !/^\d{1,10}(\.\d{1,2})?$/.test(String(v))
  )
    error("Invalid NPR amount (up to 2 decimals).");
  const [a, b = ""] = String(v).split("."),
    n = Number(a) * 100 + Number(b.padEnd(2, "0"));
  if (n < min || n > 100000000000) error("Amount outside allowed limits.");
  return n;
}
function value(q, unit) {
  const n = (BigInt(q) * BigInt(unit) + 500n) / 1000n;
  if (n > 100000000000n) error("Purchase amount exceeds workspace limit.");
  return Number(n);
}
export const purchasesOf = (s) => s.purchases ?? [];
export const purchaseReceiptsOf = (s) => s.purchaseReceipts ?? [];
export const supplierPaymentsOf = (s) => s.supplierPayments ?? [];
export const serviceCostForJob = (s, jobId) =>
  sum(purchaseReceiptsOf(s), (r) =>
    sum(
      r.lines.filter((l) => l.jobId === jobId),
      (l) => l.amountCents,
    ),
  );
export const hasPurchaseForJob = (s, jobId) =>
  purchasesOf(s).some(
    (p) => p.status !== "cancelled" && p.lines.some((l) => l.jobId === jobId),
  );
export const jobRecordedCost = (s, jobId) =>
  sum(
    s.expenses.filter((e) => e.jobId === jobId),
    (e) => e.amountCents,
  ) + serviceCostForJob(s, jobId);
export const purchasePaymentTotal = (s, id) =>
  sum(
    supplierPaymentsOf(s).filter((p) => p.purchaseId === id),
    (p) => p.amountCents,
  );
export const purchaseReceiptTotal = (s, id) =>
  sum(
    purchaseReceiptsOf(s).filter((r) => r.purchaseId === id),
    (r) => r.totalCents,
  );
export const purchaseProjection = (s, p) => {
  const paidCents = purchasePaymentTotal(s, p.id),
    receivedCents = purchaseReceiptTotal(s, p.id);
  return {
    ...p,
    paidCents,
    receivedCents,
    outstandingCents: ["draft", "cancelled"].includes(p.status)
      ? 0
      : p.totalCents - paidCents,
    receivedBalanceCents: receivedCents - paidCents,
  };
};
export function purchasingSummary(s) {
  const active = purchasesOf(s).filter((p) =>
    ["ordered", "partial", "received"].includes(p.status),
  );
  const rows = active.map((p) => purchaseProjection(s, p));
  return {
    openPurchases: rows.filter((p) => p.status !== "received").length,
    committedCents: sum(rows, (p) => p.totalCents),
    receivedCents: sum(rows, (p) => p.receivedCents),
    supplierPaidCents: sum(rows, (p) => p.paidCents),
    supplierOutstandingCents: sum(rows, (p) => p.outstandingCents),
    receivedPayableCents: sum(rows, (p) => Math.max(0, p.receivedBalanceCents)),
    advanceCents: sum(rows, (p) => Math.max(0, -p.receivedBalanceCents)),
  };
}
export function supplierBalances(s) {
  const active = purchasesOf(s).filter((p) =>
    ["ordered", "partial", "received"].includes(p.status),
  );
  return s.suppliers.map((supplier) => {
    const rows = active
      .filter((p) => p.supplierId === supplier.id)
      .map((p) => purchaseProjection(s, p));
    return {
      supplierId: supplier.id,
      committedCents: sum(rows, (p) => p.totalCents),
      receivedCents: sum(rows, (p) => p.receivedCents),
      paidCents: sum(rows, (p) => p.paidCents),
      outstandingCents: sum(rows, (p) => p.outstandingCents),
      payableCents: sum(rows, (p) => Math.max(0, p.receivedBalanceCents)),
      advanceCents: sum(rows, (p) => Math.max(0, -p.receivedBalanceCents)),
    };
  });
}
function fields(s, b) {
  const category = choice(b.category, purchaseCategories, "purchase category"),
    supplier = find(s.suppliers, b.supplierId, "Supplier");
  const types =
    category === "outsourced-service"
      ? ["manufacturer", "both"]
      : category === "finished-product"
        ? ["material", "finished", "both"]
        : ["material", "both"];
  if (!types.includes(supplier.type))
    error("Supplier type does not match this purchasing category.");
  const lines = list(b.lines, "purchase lines").map((raw) => {
    const l = object(raw, "purchase line"),
      quantityMilli = qty(l.quantity, category === "finished-product"),
      unitPriceCents = cents(l.unitPrice, 1);
    let sku = "",
      name = "",
      unit = "",
      stockId = "",
      jobId = "";
    if (category === "outsourced-service") {
      const job = find(s.jobs, l.jobId, "Production job");
      if (
        job.manufacturing !== "outsourced" ||
        job.supplierId !== supplier.id ||
        job.stage === "cancelled"
      )
        error("Choose an outsourced job belonging to this supplier.");
      jobId = job.id;
      sku = job.number;
      name = text(l.description, "service description");
      unit = text(l.unit, "service unit", 20);
    } else {
      const item = find(s.stock, l.stockId, "Stock item"),
        kind = category === "raw-material" ? "raw" : "finished";
      if (item.kind !== kind)
        error("Stock type does not match purchase category.");
      stockId = item.id;
      sku = item.code;
      name = item.name;
      unit = item.unit;
    }
    const lineTotalCents = value(quantityMilli, unitPriceCents);
    if (lineTotalCents < 1)
      error("Purchase line amount must be at least NPR 0.01.");
    return {
      id: randomUUID(),
      stockId,
      jobId,
      sku,
      name,
      unit,
      quantityMilli,
      receivedMilli: 0,
      unitPriceCents,
      lineTotalCents,
    };
  });
  if (
    category !== "outsourced-service" &&
    new Set(lines.map((l) => l.stockId)).size !== lines.length
  )
    error("Use one line per stock item.");
  if (
    category === "outsourced-service" &&
    new Set(
      lines.map(
        (l) =>
          l.jobId +
          "\u0000" +
          l.name.toLowerCase() +
          "\u0000" +
          l.unit.toLowerCase(),
      ),
    ).size !== lines.length
  )
    error("Combine identical service lines for the same job.");
  const totalCents = sum(lines, (l) => l.lineTotalCents);
  if (!Number.isSafeInteger(totalCents) || totalCents > 100000000000)
    error("Purchase amount exceeds workspace limit.");
  return {
    category,
    supplierId: supplier.id,
    dueDate: date(b.dueDate, "expected receipt date"),
    notes: optional(b.notes, "notes", 1000),
    totalCents,
    lines,
  };
}
function receive(s, p, b, actor, movement) {
  if (!["ordered", "partial"].includes(p.status))
    error("Confirm an open purchase before receiving.", 409);
  const ref = reference(b.reference);
  if (purchaseReceiptsOf(s).some((r) => r.reference === ref))
    error("Receipt reference already used.", 409);
  const rows = list(b.lines, "receipt lines"),
    seen = new Set(),
    receiptDate = date(b.date, "receipt date");
  const lines = rows.map((raw) => {
    const row = object(raw, "receipt line"),
      l = find(p.lines, row.lineId, "Purchase line");
    if (seen.has(l.id)) error("Duplicate receipt line.");
    seen.add(l.id);
    const quantityMilli = qty(row.quantity, p.category === "finished-product"),
      next = l.receivedMilli + quantityMilli;
    if (next > l.quantityMilli)
      error("Receipt exceeds remaining ordered quantity.", 409);
    const stockId = l.stockId,
      jobId = l.jobId;
    if (stockId) {
      const item = find(s.stock, stockId, "Stock item");
      if (Math.round(item.quantity * 1000) + quantityMilli > 1000000000)
        error("Stock quantity exceeds limit.", 409);
    } else if (find(s.jobs, jobId, "Production job").stage === "cancelled")
      error("Cannot accept service against a cancelled job.", 409);
    return {
      lineId: l.id,
      stockId,
      jobId,
      sku: l.sku,
      name: l.name,
      unit: l.unit,
      quantityMilli,
      unitPriceCents: l.unitPriceCents,
      amountCents:
        value(next, l.unitPriceCents) -
        value(l.receivedMilli, l.unitPriceCents),
      ...(jobId
        ? {
            costTreatment:
              find(s.jobs, jobId, "Production job").stage === "completed"
                ? "late-job"
                : "job-input",
          }
        : {}),
    };
  });
  const r = stamp({
    purchaseId: p.id,
    supplierId: p.supplierId,
    reference: ref,
    date: receiptDate,
    lines,
    totalCents: sum(lines, (l) => l.amountCents),
    notes: optional(b.notes, "notes", 1000),
  });
  for (const line of lines) {
    const l = find(p.lines, line.lineId, "Purchase line");
    l.receivedMilli += line.quantityMilli;
    if (line.stockId) {
      const m = movement(
        s,
        find(s.stock, line.stockId, "Stock item"),
        line.quantityMilli / 1000,
        "purchase receipt",
        ref,
        actor,
        p.id,
        line.amountCents,
      );
      m.supplierId = p.supplierId;
      m.purchaseReceiptId = r.id;
    }
  }
  s.purchaseReceipts.push(r);
  p.status = p.lines.every((l) => l.receivedMilli === l.quantityMilli)
    ? "received"
    : "partial";
  if (p.status === "received") p.receivedAt = r.createdAt;
  return r;
}
function pay(s, p, b) {
  if (!["ordered", "partial", "received"].includes(p.status))
    error("Confirm the purchase before recording payment.", 409);
  const ref = reference(b.reference),
    amountCents = cents(b.amount, 1);
  if (
    supplierPaymentsOf(s).some((x) => x.reference === ref) ||
    s.expenses.some((x) => x.reference === ref)
  )
    error("Payment or expense reference already used.", 409);
  if (amountCents > p.totalCents - purchasePaymentTotal(s, p.id))
    error("Payment exceeds outstanding purchase commitment.", 409);
  const result = stamp({
    purchaseId: p.id,
    supplierId: p.supplierId,
    reference: ref,
    amountCents,
    date: date(b.date, "payment date"),
    method: choice(
      b.method,
      ["cash", "bank", "wallet", "other"],
      "payment method",
    ),
    notes: optional(b.notes, "notes", 1000),
  });
  s.supplierPayments.push(result);
  return result;
}
export function executePurchase(s, action, body, actor, movement) {
  if (!canAct(actor, action)) error("Purchase permission required.", 403);
  const b = object(body, "purchase action");
  s.purchases ??= [];
  s.purchaseReceipts ??= [];
  s.supplierPayments ??= [];
  let result;
  if (action === "purchase-create") {
    if (s.purchases.length >= 2000)
      error("Purchase workspace limit reached.", 409);
    const next = (s.counters.PO || 0) + 1;
    result = stamp({
      number: "PO-" + String(next).padStart(5, "0"),
      status: "draft",
      ...fields(s, b),
    });
    s.counters.PO = next;
    s.purchases.push(result);
  } else {
    const p = find(s.purchases, b.id, "Purchase order");
    switch (action) {
      case "purchase-update":
        if (p.status !== "draft")
          error("Only draft purchases can be edited.", 409);
        Object.assign(p, fields(s, b));
        result = p;
        break;
      case "purchase-confirm":
        if (p.status !== "draft")
          error("Only draft purchases can be confirmed.", 409);
        if (
          p.category === "outsourced-service" &&
          p.lines.some(
            (l) =>
              find(s.jobs, l.jobId, "Production job").stage === "cancelled",
          )
        )
          error("Linked job was cancelled.", 409);
        p.status = "ordered";
        p.confirmedAt = new Date().toISOString();
        result = p;
        break;
      case "purchase-cancel":
        if (
          !["draft", "ordered"].includes(p.status) ||
          purchaseReceiptsOf(s).some((r) => r.purchaseId === p.id) ||
          purchasePaymentTotal(s, p.id)
        )
          error(
            "Only purchases without receipts or payments can be cancelled.",
            409,
          );
        p.status = "cancelled";
        p.cancelledAt = new Date().toISOString();
        result = p;
        break;
      case "purchase-receive":
        if (s.purchaseReceipts.length >= 10000)
          error("Receipt workspace limit reached.", 409);
        result = receive(s, p, b, actor, movement);
        break;
      case "purchase-pay":
        if (s.supplierPayments.length >= 10000)
          error("Supplier payment workspace limit reached.", 409);
        result = pay(s, p, b);
        break;
      default:
        error("Unknown purchase action.", 404);
    }
  }
  return result;
}
