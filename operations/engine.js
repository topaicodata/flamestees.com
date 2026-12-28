import { randomUUID } from "node:crypto";
import { ROLES, canAct } from "./access.js";
import {
  valueMovement,
  extendedCost,
  setOpeningCost,
  approveJobCost,
  freezeJobCost,
  inventoryValuation,
  jobCostProjection,
} from "./costing.js";
import {
  executePurchase,
  purchasesOf,
  purchaseProjection,
  purchaseReceiptsOf,
  supplierPaymentsOf,
  purchasingSummary,
  supplierBalances,
  jobRecordedCost,
  hasPurchaseForJob,
} from "./purchasing.js";

const MAX_QTY = 1_000_000;
const MAX_CENTS = 100_000_000_000;
const fail = (message, status = 400) => {
  const e = new Error(message);
  e.status = status;
  throw e;
};
const id = () => randomUUID();
const now = () => new Date().toISOString();
const str = (v, label, max = 120, required = true) => {
  if (typeof v !== "string" || v.trim().length > max || (required && !v.trim()))
    fail("Enter valid " + label + ".");
  return v.trim();
};
const optional = (v, label, max = 120) => str(v ?? "", label, max, false);
const one = (v, options, label) => {
  if (!options.includes(v)) fail("Invalid " + label + ".");
  return v;
};
const integer = (v, label, min = 0, max = MAX_QTY) => {
  if (typeof v === "string" && /^\d+$/.test(v)) v = Number(v);
  if (!Number.isSafeInteger(v) || v < min || v > max)
    fail("Invalid " + label + ".");
  return v;
};
const decimalQty = (v, label, min = 0, max = MAX_QTY) => {
  if (
    !["string", "number"].includes(typeof v) ||
    !/^\d{1,7}(\.\d{1,3})?$/.test(String(v))
  )
    fail("Invalid " + label + " (up to 3 decimals).");
  const [whole, part = ""] = String(v).split(".");
  const q = (Number(whole) * 1000 + Number(part.padEnd(3, "0"))) / 1000;
  if (q < min || q > max) fail("Invalid " + label + ".");
  return q;
};
export const money = (v, label = "amount", min = 0) => {
  if (!["string", "number"].includes(typeof v)) fail("Invalid " + label + ".");
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(String(v)))
    fail("Invalid " + label + " (NPR, up to 2 decimals).");
  const [whole, fraction = ""] = String(v).split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents < min || cents > MAX_CENTS)
    fail("Invalid " + label + ".");
  return cents;
};
const date = (v, label, required = false) => {
  if (v === undefined || v === "") {
    if (!required) return "";
    fail("Enter " + label + ".");
  }
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    v < "2000-01-01" ||
    v > "2100-12-31"
  )
    fail("Invalid " + label + ".");
  const timestamp = Date.parse(v + "T00:00:00Z");
  if (
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toISOString().slice(0, 10) !== v
  )
    fail("Invalid " + label + ".");
  return v;
};
const list = (v, label, min = 1, max = 50) => {
  if (!Array.isArray(v) || v.length < min || v.length > max)
    fail("Invalid " + label + ".");
  return v;
};
const find = (items, key, label) => {
  const found = items.find((item) => item.id === key);
  if (!found) fail(label + " not found.", 404);
  return found;
};
const unique = (items, field, value, label, except) => {
  if (items.some((x) => x[field] === value && x.id !== except))
    fail(label + " already exists.", 409);
};
const ref = (v, label) => str(v, label, 80).toUpperCase();
const sum = (arr, fn) => arr.reduce((n, x) => n + fn(x), 0);
const maxTotal = (v) => {
  if (!Number.isSafeInteger(v) || v > MAX_CENTS)
    fail("Order amount exceeds demo limit.");
  return v;
};
const seq = (s, name) => {
  s.counters[name] = (s.counters[name] || 0) + 1;
  return name + "-" + String(s.counters[name]).padStart(5, "0");
};
const stamp = (fields) => ({ id: id(), createdAt: now(), ...fields });
const email = (v) => {
  const x = optional(v, "email", 254).toLowerCase();
  if (x && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)) fail("Invalid email.");
  return x;
};
const phone = (v) => {
  const x = optional(v, "phone", 40);
  if (x && !/^[\d+() .-]+$/.test(x)) fail("Invalid phone.");
  return x;
};
const note = (v) => optional(v, "notes", 1000);
const audit = (s, action, target, actor, identity) => {
  s.audit.push(
    stamp({
      action,
      targetId: target.id,
      actor,
      ...(identity ? { actorId: identity.id, actorName: identity.name } : {}),
    }),
  );
  if (s.audit.length > 1000) s.audit.shift();
};
const arrived = (order) => sum(order.lines, (l) => l.delivered);
const activeJob = (j) => !["completed", "cancelled"].includes(j.stage);
const paid = (s, o) =>
  sum(
    s.payments.filter((p) => p.orderId === o.id),
    (p) => p.amountCents,
  );
const unitsOrdered = (order) => sum(order.lines, (l) => l.quantity);
const stock = (s, stockId) => find(s.stock, stockId, "Stock item");
const product = (s, productId) => find(s.products, productId, "Product");
const finished = (s, productId) => {
  const item = s.stock.find(
    (x) => x.kind === "finished" && x.productId === productId,
  );
  if (!item) fail("Finished stock record missing.", 409);
  return item;
};
const cap = (s) => {
  // Scope explicitly bounded to one small demonstration workspace. Never silently truncate financial records.
  for (const field of [
    "customers",
    "products",
    "suppliers",
    "orders",
    "jobs",
    "stock",
    "movements",
    "payments",
    "expenses",
  ]) {
    if (
      s[field].length >
      (["movements", "payments", "expenses"].includes(field) ? 10000 : 2000)
    )
      fail("Workspace limit reached. Contact administrator.", 409);
  }
};
export function emptyState() {
  return {
    schemaVersion: 1,
    counters: {},
    customers: [],
    products: [],
    suppliers: [],
    orders: [],
    jobs: [],
    stock: [],
    movements: [],
    payments: [],
    expenses: [],
    audit: [],
  };
}
function movement(
  s,
  item,
  delta,
  reason,
  reference,
  actor,
  relatedId = "",
  incomingCents = null,
) {
  const scale = item.kind === "raw" ? 1000 : 1;
  const scaled = Math.round(delta * scale),
    current = Math.round(item.quantity * scale);
  if (
    !Number.isFinite(delta) ||
    Math.abs(delta * scale - scaled) > 0.000001 ||
    !scaled ||
    Math.abs(scaled) > MAX_QTY * scale ||
    current + scaled < 0 ||
    current + scaled > MAX_QTY * scale
  ) {
    fail("Insufficient stock or invalid movement for " + item.name + ".", 409);
  }
  const cost = valueMovement(item, delta, incomingCents);
  item.quantity = (current + scaled) / scale;
  const m = stamp({
    stockId: item.id,
    delta,
    balance: item.quantity,
    reason,
    reference,
    relatedId,
    actor,
    ...cost,
  });
  s.movements.push(m);
  return m;
}
function createCustomer(s, b) {
  const x = stamp({
    name: str(b.name, "customer name"),
    company: optional(b.company, "company"),
    email: email(b.email),
    phone: phone(b.phone),
    address: optional(b.address, "address", 250),
    notes: note(b.notes),
  });
  s.customers.push(x);
  return x;
}
function createProduct(s, b) {
  const sku = ref(b.sku, "SKU");
  unique(s.products, "sku", sku, "SKU");
  const x = stamp({
    sku,
    name: str(b.name, "product name"),
    size: optional(b.size, "size", 40),
    color: optional(b.color, "colour", 50),
    priceCents: money(b.price ?? "0", "default price"),
    catalogueId: optional(b.catalogueId, "public product ID", 80),
  });
  unique(s.stock, "code", "FG-" + sku, "Stock code");
  s.products.push(x);
  s.stock.push(
    stamp({
      code: "FG-" + sku,
      kind: "finished",
      productId: x.id,
      name: x.name + " [" + sku + "]",
      unit: "pcs",
      quantity: 0,
      reorderLevel: 0,
    }),
  );
  return x;
}
function createSupplier(s, b) {
  const x = stamp({
    name: str(b.name, "supplier name"),
    type: one(
      b.type,
      ["material", "finished", "manufacturer", "both"],
      "supplier type",
    ),
    email: email(b.email),
    phone: phone(b.phone),
    notes: note(b.notes),
  });
  s.suppliers.push(x);
  return x;
}
function quoteFields(s, b) {
  find(s.customers, b.customerId, "Customer");
  const lines = list(b.lines, "order items", 1, 40).map((l) => {
    if (!l || typeof l !== "object") fail("Invalid order item.");
    const p = product(s, l.productId);
    const quantity = integer(l.quantity, "quantity", 1, 100000);
    const priceCents = money(l.unitPrice, "unit price");
    maxTotal(quantity * priceCents);
    return {
      id: id(),
      productId: p.id,
      sku: p.sku,
      name: p.name,
      size: p.size,
      color: p.color,
      quantity,
      priceCents,
      delivered: 0,
    };
  });
  if (new Set(lines.map((l) => l.productId)).size !== lines.length)
    fail("Use one line per SKU.");
  return {
    customerId: b.customerId,
    salesType: one(b.salesType, ["retail", "wholesale", "bulk"], "sales type"),
    source: one(
      b.source,
      ["website", "walk-in", "phone", "social", "other"],
      "order source",
    ),
    dueDate: date(b.dueDate, "due date", true),
    notes: note(b.notes),
    lines,
    totalCents: maxTotal(sum(lines, (l) => l.priceCents * l.quantity)),
  };
}
function createQuote(s, b) {
  const inquiryId = optional(b.inquiryId, "inquiry ID", 80);
  if (inquiryId && s.orders.some((o) => o.inquiryId === inquiryId))
    fail("Inquiry already converted to quotation.", 409);
  const x = stamp({
    number: seq(s, "ORD"),
    status: "quote",
    inquiryId,
    ...quoteFields(s, b),
  });
  s.orders.push(x);
  return x;
}
function jobCreate(s, b) {
  const p = product(s, b.productId);
  const manufacturing = one(
    b.manufacturing,
    ["in-house", "outsourced"],
    "manufacturing method",
  );
  const supplierId = optional(b.supplierId, "supplier", 80);
  if (manufacturing === "outsourced") {
    const supplier = find(s.suppliers, supplierId, "Manufacturer");
    if (!["manufacturer", "both"].includes(supplier.type))
      fail("Choose a manufacturing supplier.");
  } else if (supplierId)
    fail("In-house jobs do not have an outsourced manufacturer.");
  const quantity = integer(b.quantity, "production quantity", 1, 100000);
  const allocations = list(b.allocations ?? [], "order allocations", 0, 50).map(
    (a) => {
      if (!a || typeof a !== "object") fail("Invalid allocation.");
      const o = find(s.orders, a.orderId, "Order");
      if (o.status !== "confirmed")
        fail("Production requires a confirmed order.");
      const line = find(o.lines, a.lineId, "Order line");
      if (line.productId !== p.id) fail("Job SKU must match order line.");
      const q = integer(a.quantity, "allocated quantity", 1, 100000);
      const open = sum(s.jobs.filter(activeJob), (j) =>
        sum(
          j.allocations.filter(
            (i) => i.lineId === line.id && i.orderId === o.id,
          ),
          (i) => i.quantity,
        ),
      );
      if (open + q > line.quantity - line.delivered)
        fail("Allocation exceeds remaining unallocated order quantity.", 409);
      return {
        orderId: o.id,
        lineId: line.id,
        orderNumber: o.number,
        quantity: q,
      };
    },
  );
  if (
    new Set(allocations.map((a) => a.orderId + ":" + a.lineId)).size !==
    allocations.length
  )
    fail("Duplicate order allocation.");
  if (sum(allocations, (a) => a.quantity) > quantity)
    fail("Allocated quantity exceeds job quantity.");
  const x = stamp({
    number: seq(s, "JOB"),
    productId: p.id,
    quantity,
    manufacturing,
    supplierId,
    allocations,
    dueDate: date(b.dueDate, "production deadline", true),
    assignee: optional(b.assignee, "assignee", 100),
    notes: note(b.notes),
    stage: "planned",
    history: [{ stage: "planned", at: now() }],
    qc: null,
    receivedQuantity: 0,
  });
  s.jobs.push(x);
  return x;
}
const stages = {
  "in-house": ["planned", "cutting", "stitching", "finishing", "qc"],
  outsourced: ["planned", "outsourced", "qc"],
};
function jobStage(s, b, actor) {
  const j = find(s.jobs, b.id, "Production job");
  if (!activeJob(j)) fail("Job is closed.", 409);
  const stage = one(
    b.stage,
    [
      "planned",
      "cutting",
      "stitching",
      "finishing",
      "outsourced",
      "qc",
      "completed",
      "cancelled",
    ],
    "job stage",
  );
  if (stage === "cancelled") {
    if (actor !== "owner")
      fail("Owner permission required to cancel a job.", 403);
    if (
      j.stage !== "planned" ||
      s.movements.some((m) => m.relatedId === j.id) ||
      s.expenses.some((e) => e.jobId === j.id) ||
      hasPurchaseForJob(s, j.id)
    )
      fail(
        "Only unstarted jobs without issued materials, recorded expenses or active service purchases can be cancelled.",
        409,
      );
  } else if (stage === "completed") {
    if (j.stage !== "qc" || !j.qc || j.qc.rework !== 0)
      fail("Record final QC with zero rework before completing.", 409);
    const cost = freezeJobCost(s, j);
    if (j.qc.accepted)
      movement(
        s,
        finished(s, j.productId),
        j.qc.accepted,
        "production receipt",
        j.number,
        actor,
        j.id,
        cost,
      );
    j.receivedQuantity = j.qc.accepted;
    j.completedAt = now();
  } else {
    const chain = stages[j.manufacturing];
    if (chain[chain.indexOf(j.stage) + 1] !== stage)
      fail("Invalid production stage transition.", 409);
  }
  j.stage = stage;
  j.history.push({ stage, at: now() });
  return j;
}
function jobQuality(s, b) {
  const j = find(s.jobs, b.id, "Production job");
  if (j.stage !== "qc")
    fail("QC is available only at the quality control stage.", 409);
  const accepted = integer(b.accepted, "accepted quantity", 0, j.quantity);
  const rejected = integer(b.rejected, "rejected quantity", 0, j.quantity);
  const rework = integer(b.rework, "rework quantity", 0, j.quantity);
  if (accepted + rejected + rework !== j.quantity)
    fail("Accepted, rejected and rework must total job quantity.");
  j.qc = { accepted, rejected, rework, notes: note(b.notes), at: now() };
  return j;
}
function delivery(s, b, actor) {
  const o = find(s.orders, b.id, "Order");
  if (o.status !== "confirmed")
    fail("Only confirmed orders may be delivered.", 409);
  const reference = ref(b.reference, "delivery reference");
  if (
    s.movements.some(
      (m) => m.reason === "delivery" && m.reference === reference,
    )
  )
    fail("Delivery reference already used.", 409);
  const rows = list(b.lines, "delivery lines", 1, 40);
  if (new Set(rows.map((x) => x?.lineId)).size !== rows.length)
    fail("Duplicate delivery line.");
  for (const row of rows) {
    const line = find(o.lines, row?.lineId, "Order line");
    const quantity = integer(
      row.quantity,
      "delivery quantity",
      1,
      line.quantity - line.delivered,
    );
    // Do not dispatch items covered by an unfinished linked job; unallocated stock can be delivered separately.
    const open = sum(s.jobs.filter(activeJob), (j) =>
      sum(
        j.allocations.filter((a) => a.orderId === o.id && a.lineId === line.id),
        (a) => a.quantity,
      ),
    );
    if (quantity > line.quantity - line.delivered - open)
      fail(
        "Complete or cancel linked production before delivering its allocated units.",
        409,
      );
    movement(
      s,
      finished(s, line.productId),
      -quantity,
      "delivery",
      reference,
      actor,
      o.id,
    );
    line.delivered += quantity;
  }
  if (arrived(o) === unitsOrdered(o)) {
    o.status = "delivered";
    o.deliveredAt = now();
  }
  return o;
}
function payment(s, b) {
  const o = find(s.orders, b.orderId, "Order");
  if (!["confirmed", "delivered"].includes(o.status))
    fail("Payment requires a confirmed order.", 409);
  const amountCents = money(b.amount, "payment amount", 1);
  if (amountCents > o.totalCents - paid(s, o))
    fail("Payment exceeds outstanding balance.", 409);
  const reference = ref(b.reference, "payment reference");
  unique(s.payments, "reference", reference, "Payment reference");
  const x = stamp({
    orderId: o.id,
    amountCents,
    reference,
    method: one(
      b.method,
      ["cash", "bank", "wallet", "other"],
      "payment method",
    ),
    date: date(b.date, "payment date", true),
    notes: note(b.notes),
  });
  s.payments.push(x);
  return x;
}
function expense(s, b) {
  const orderId = optional(b.orderId, "order", 80),
    jobId = optional(b.jobId, "job", 80);
  if (orderId && jobId) fail("Link an expense to an order OR a job, not both.");
  if (orderId) {
    const o = find(s.orders, orderId, "Order");
    if (!["confirmed", "delivered"].includes(o.status))
      fail("Expense requires confirmed order.");
  }
  if (jobId) {
    const j = find(s.jobs, jobId, "Job");
    if (j.stage === "cancelled") fail("Cancelled job.");
  }
  const reference = ref(b.reference, "expense reference");
  unique(s.expenses, "reference", reference, "Expense reference");
  if (supplierPaymentsOf(s).some((p) => p.reference === reference))
    fail(
      "Reference already used for a supplier payment. Do not record a second expense.",
      409,
    );
  const x = stamp({
    orderId,
    jobId,
    reference,
    costTreatment: jobId
      ? find(s.jobs, jobId, "Production job").stage === "completed"
        ? "late-job"
        : "job-input"
      : "period-expense",
    amountCents: money(b.amount, "expense amount", 1),
    category: one(
      b.category,
      ["material", "labour", "outsourcing", "transport", "overhead", "other"],
      "expense category",
    ),
    date: date(b.date, "expense date", true),
    notes: note(b.notes),
  });
  s.expenses.push(x);
  return x;
}
export function execute(s, action, b, actor = "owner", identity = null) {
  if (!ROLES.includes(actor)) fail("Sign in required.", 401);
  if (!canAct(actor, action))
    fail(
      actor === "production"
        ? "Owner permission required."
        : "Permission required for this action.",
      403,
    );
  if (!b || typeof b !== "object" || Array.isArray(b)) fail("Invalid request.");
  let x;
  switch (action) {
    case "customer-create":
      x = createCustomer(s, b);
      break;
    case "customer-update": {
      x = find(s.customers, b.id, "Customer");
      Object.assign(x, {
        name: str(b.name, "customer name"),
        company: optional(b.company, "company"),
        email: email(b.email),
        phone: phone(b.phone),
        address: optional(b.address, "address", 250),
        notes: note(b.notes),
      });
      break;
    }
    case "product-create":
      x = createProduct(s, b);
      break;
    case "product-update": {
      x = product(s, b.id);
      Object.assign(x, {
        name: str(b.name, "product name"),
        priceCents: money(b.price, "default price"),
        catalogueId: optional(b.catalogueId, "public product ID", 80),
      });
      finished(s, x.id).name = x.name + " [" + x.sku + "]";
      break;
    }
    case "supplier-create":
      x = createSupplier(s, b);
      break;
    case "quote-create":
      x = createQuote(s, b);
      break;
    case "quote-update": {
      x = find(s.orders, b.id, "Order");
      if (x.status !== "quote") fail("Only quotations can be edited.", 409);
      Object.assign(x, quoteFields(s, b));
      break;
    }
    case "order-confirm": {
      x = find(s.orders, b.id, "Order");
      if (x.status !== "quote") fail("Only a quotation can be confirmed.", 409);
      x.status = "confirmed";
      x.confirmedAt = now();
      break;
    }
    case "order-cancel": {
      x = find(s.orders, b.id, "Order");
      if (
        !["quote", "confirmed"].includes(x.status) ||
        paid(s, x) ||
        arrived(x) ||
        s.jobs.some(
          (j) =>
            j.stage !== "cancelled" &&
            j.allocations.some((a) => a.orderId === x.id),
        ) ||
        s.expenses.some((e) => e.orderId === x.id)
      )
        fail(
          "Cancel linked jobs and resolve payments, deliveries or expenses first.",
          409,
        );
      x.status = "cancelled";
      break;
    }
    case "order-deliver":
      x = delivery(s, b, actor);
      break;
    case "job-create":
      x = jobCreate(s, b);
      break;
    case "job-stage":
      x = jobStage(s, b, actor);
      break;
    case "job-qc":
      x = jobQuality(s, b);
      break;
    case "material-create": {
      const code = ref(b.code, "material code");
      unique(s.stock, "code", code, "Stock code");
      x = stamp({
        code,
        kind: "raw",
        productId: "",
        name: str(b.name, "material name"),
        unit: str(b.unit, "unit", 20),
        quantity: 0,
        reorderLevel: decimalQty(b.reorderLevel ?? 0, "reorder level"),
      });
      s.stock.push(x);
      break;
    }
    case "stock-adjust": {
      const item = stock(s, b.stockId),
        reference = ref(b.reference, "stock reference");
      if (
        s.movements.some(
          (m) => m.reason === "adjustment" && m.reference === reference,
        )
      )
        fail("Stock reference already used.", 409);
      const direction = one(b.direction, ["in", "out"], "stock direction");
      const quantity =
        item.kind === "raw"
          ? decimalQty(b.quantity, "stock quantity", 0.001)
          : integer(b.quantity, "stock quantity", 1);
      const supplierId = optional(b.supplierId, "supplier", 80);
      if (supplierId) {
        if (direction !== "in") fail("Supplier is only for stock receipts.");
        find(s.suppliers, supplierId, "Supplier");
      }
      const incoming =
        direction === "in" && b.unitCost !== undefined && b.unitCost !== ""
          ? extendedCost(quantity, money(b.unitCost, "unit cost"))
          : null;
      const m = movement(
        s,
        item,
        direction === "in" ? quantity : -quantity,
        "adjustment",
        reference,
        actor,
        "",
        incoming,
      );
      m.notes = str(b.notes, "adjustment reason", 200);
      m.supplierId = supplierId;
      x = m;
      break;
    }
    case "material-issue": {
      const j = find(s.jobs, b.jobId, "Job");
      if (!activeJob(j) || j.stage === "qc")
        fail("Cannot issue materials at this stage.", 409);
      const item = stock(s, b.stockId);
      if (item.kind !== "raw") fail("Select raw material.");
      const reference = ref(b.reference, "issue reference");
      if (
        s.movements.some(
          (m) => m.reason === "material issue" && m.reference === reference,
        )
      )
        fail("Material issue reference already used.", 409);
      x = movement(
        s,
        item,
        -decimalQty(b.quantity, "issued quantity", 0.001),
        "material issue",
        reference,
        actor,
        j.id,
      );
      break;
    }
    case "stock-opening-cost":
      x = setOpeningCost(s, b, money);
      break;
    case "job-cost-approve":
      x = approveJobCost(s, b, money);
      break;
    case "payment-create":
      x = payment(s, b);
      break;
    case "expense-create":
      x = expense(s, b);
      break;
    default:
      if (action.startsWith("purchase-"))
        x = executePurchase(s, action, b, actor, movement);
      else fail("Unknown operation.", 404);
  }
  cap(s);
  audit(s, action, x, actor, identity);
  return x;
}
export function summarize(s) {
  const open = s.orders.filter((o) => o.status === "confirmed");
  const booked = s.orders.filter((o) =>
    ["confirmed", "delivered"].includes(o.status),
  );
  const jobs = s.jobs.filter(activeJob);
  const today = new Date().toISOString().slice(0, 10);
  const cashReceivedCents = sum(s.payments, (p) => p.amountCents),
    recordedExpensesCents = sum(s.expenses, (e) => e.amountCents);
  const purchasing = purchasingSummary(s);
  return {
    activeOrders: open.length,
    unitsInProduction: sum(jobs, (j) => j.quantity),
    overdueOrders: open.filter((o) => o.dueDate < today).length,
    outstandingCents: sum(booked, (o) => o.totalCents - paid(s, o)),
    bookedValueCents: sum(booked, (o) => o.totalCents),
    cashReceivedCents,
    recordedExpensesCents,
    recordedCashDifferenceCents:
      cashReceivedCents - recordedExpensesCents - purchasing.supplierPaidCents,
    purchasing,
    pipeline: Object.entries(
      jobs.reduce(
        (a, j) => ((a[j.stage] = (a[j.stage] || 0) + j.quantity), a),
        {},
      ),
    ).map(([stage, quantity]) => ({ stage, quantity })),
  };
}
export function projectState(s, role) {
  if (role === "finance") {
    const full = projectState(s, "owner");
    // Finance reviews values and records payments/expenses, not administration or audit history.
    const {
      customers,
      products,
      orders,
      jobs,
      stock,
      suppliers,
      movements,
      payments,
      expenses,
      purchases,
      purchaseReceipts,
      supplierPayments,
      supplierBalances,
      costing,
      summary,
    } = full;
    return {
      customers,
      products,
      orders,
      jobs,
      stock,
      suppliers,
      movements,
      payments,
      expenses,
      purchases,
      purchaseReceipts,
      supplierPayments,
      supplierBalances,
      costing,
      summary,
    };
  }
  if (role === "owner") {
    const state = structuredClone(s);
    state.orders = state.orders.map((o) => {
      const directExpensesCents = sum(
        s.expenses.filter((e) => e.orderId === o.id),
        (e) => e.amountCents,
      );
      const allocatedJobCostCents = sum(
        s.jobs.filter((j) => j.stage !== "cancelled"),
        (j) => {
          const units = sum(
            j.allocations.filter((a) => a.orderId === o.id),
            (a) => a.quantity,
          );
          return Math.round((jobRecordedCost(s, j.id) / j.quantity) * units);
        },
      );
      return {
        ...o,
        paidCents: paid(s, o),
        outstandingCents:
          o.status === "cancelled" ? 0 : o.totalCents - paid(s, o),
        directExpensesCents,
        allocatedJobCostCents,
        indicativeContributionCents: ["confirmed", "delivered"].includes(
          o.status,
        )
          ? o.totalCents - directExpensesCents - allocatedJobCostCents
          : null,
      };
    });
    state.jobs = state.jobs.map((j) => ({
      ...j,
      recordedCostCents: jobRecordedCost(s, j.id),
    }));
    state.purchases = purchasesOf(s).map((p) => purchaseProjection(s, p));
    state.purchaseReceipts = structuredClone(purchaseReceiptsOf(s));
    state.supplierPayments = structuredClone(supplierPaymentsOf(s));
    state.supplierBalances = supplierBalances(s);
    state.costing = {
      inventory: s.stock.map(inventoryValuation),
      jobs: s.jobs.map((j) => jobCostProjection(s, j)),
      valuationEntries: structuredClone(s.valuationEntries ?? []),
    };
    return { ...state, summary: summarize(s) };
  }
  if (role === "sales") {
    const orders = s.orders.map(
      ({
        id,
        number,
        status,
        customerId,
        salesType,
        source,
        dueDate,
        notes,
        lines,
        totalCents,
        createdAt,
      }) => {
        const p = paid(s, { id });
        return {
          id,
          number,
          status,
          customerId,
          salesType,
          source,
          dueDate,
          notes,
          lines: structuredClone(lines),
          totalCents,
          createdAt,
          paidCents: p,
          outstandingCents: status === "cancelled" ? 0 : totalCents - p,
        };
      },
    );
    const products = s.products.map(
      ({ id, sku, name, size, color, priceCents, catalogueId }) => ({
        id,
        sku,
        name,
        size,
        color,
        priceCents,
        catalogueId,
      }),
    );
    const stock = s.stock
      .filter((x) => x.kind === "finished")
      .map(
        ({
          id,
          code,
          name,
          kind,
          unit,
          quantity,
          reorderLevel,
          productId,
        }) => ({
          id,
          code,
          name,
          kind,
          unit,
          quantity,
          reorderLevel,
          productId,
        }),
      );
    const jobs = s.jobs.map(
      ({ id, number, productId, stage, allocations }) => ({
        id,
        number,
        productId,
        stage,
        allocations: allocations.map(
          ({ orderId, lineId, orderNumber, quantity }) => ({
            orderId,
            lineId,
            orderNumber,
            quantity,
          }),
        ),
      }),
    );
    const payments = s.payments.map(
      ({ id, orderId, date, reference, amountCents }) => ({
        id,
        orderId,
        date,
        reference,
        amountCents,
      }),
    );
    const confirmed = orders.filter((o) => o.status === "confirmed");
    return {
      customers: structuredClone(s.customers),
      products,
      orders,
      stock,
      jobs,
      payments,
      summary: {
        activeOrders: confirmed.length,
        quotations: orders.filter((o) => o.status === "quote").length,
        outstandingCents: sum(
          orders.filter((o) => ["confirmed", "delivered"].includes(o.status)),
          (o) => o.outstandingCents,
        ),
      },
    };
  }
  if (role === "inventory") {
    const { products, jobs, stock } = projectState(s, "production");
    const movements = s.movements.map(
      ({
        id,
        stockId,
        createdAt,
        delta,
        balance,
        reference,
        reason,
        notes,
        supplierId,
      }) => ({
        id,
        stockId,
        createdAt,
        delta,
        balance,
        reference,
        reason,
        notes,
        supplierId,
      }),
    );
    return {
      products,
      jobs,
      stock,
      movements,
      suppliers: structuredClone(s.suppliers),
      purchases: purchasesOf(s).map((p) => purchaseProjection(s, p)),
      purchaseReceipts: structuredClone(purchaseReceiptsOf(s)),
      supplierPayments: structuredClone(supplierPaymentsOf(s)),
      supplierBalances: supplierBalances(s),
      summary: {
        purchasing: purchasingSummary(s),
        lowStock: stock.filter((x) => x.quantity <= x.reorderLevel).length,
      },
    };
  }
  if (role !== "production") fail("Sign in required.", 401);
  // Explicit least-privilege projection: no customer details, quotes, payments, prices, or finance summary.
  return {
    products: s.products.map(({ id, sku, name, size, color }) => ({
      id,
      sku,
      name,
      size,
      color,
    })),
    jobs: s.jobs.map(
      ({
        id,
        number,
        productId,
        quantity,
        manufacturing,
        supplierId,
        allocations,
        dueDate,
        assignee,
        notes,
        stage,
        history,
        qc,
        receivedQuantity,
      }) => ({
        id,
        number,
        productId,
        quantity,
        manufacturing,
        supplierId,
        allocations: allocations.map(({ orderNumber, quantity }) => ({
          orderNumber,
          quantity,
        })),
        dueDate,
        assignee,
        notes,
        stage,
        history,
        qc,
        receivedQuantity,
      }),
    ),
    stock: s.stock.map(
      ({ id, code, name, kind, unit, quantity, reorderLevel, productId }) => ({
        id,
        code,
        name,
        kind,
        unit,
        quantity,
        reorderLevel,
        productId,
      }),
    ),
    suppliers: s.suppliers.map(({ id, name, type }) => ({ id, name, type })),
    summary: {
      unitsInProduction: sum(s.jobs.filter(activeJob), (j) => j.quantity),
      pipeline: summarize(s).pipeline,
    },
  };
}
