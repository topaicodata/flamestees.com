import { inventoryValuation, jobCostProjection } from "./costing.js";
import {
  purchaseReceiptsOf,
  supplierPaymentsOf,
  purchasesOf,
  purchaseProjection,
} from "./purchasing.js";
const sum = (items, fn) => items.reduce((n, x) => n + fn(x), 0);
const known = (v) => Number.isSafeInteger(v) && v >= 0;
const fail = (m, status = 400) => {
  const e = new Error(m);
  e.status = status;
  throw e;
};
const formatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kathmandu",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export function businessDay(v = new Date()) {
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  const f = Object.fromEntries(
    formatter.formatToParts(d).map((p) => [p.type, p.value]),
  );
  return f.year + "-" + f.month + "-" + f.day;
}
const validDate = (v) =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  v >= "2000-01-01" &&
  v <= "2100-12-31" &&
  Number.isFinite(Date.parse(v + "T00:00:00Z")) &&
  new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;
const bucket = () => ({
  quantity: 0,
  revenueCents: 0,
  knownCogsCents: 0,
  knownRevenueCents: 0,
  unknownCostLines: 0,
  unmatchedLines: 0,
});
function addDelivery(b, row) {
  if (!row) {
    b.unmatchedLines++;
    return;
  }
  b.quantity += row.quantity;
  b.revenueCents += row.revenueCents;
  if (known(row.costCents)) {
    b.knownCogsCents += row.costCents;
    b.knownRevenueCents += row.revenueCents;
  } else b.unknownCostLines++;
}
function finish(b) {
  const complete = b.unknownCostLines === 0 && b.unmatchedLines === 0;
  return {
    ...b,
    cogsCents: complete ? b.knownCogsCents : null,
    grossProfitCents: complete ? b.revenueCents - b.knownCogsCents : null,
    knownSubsetGrossCents: b.knownRevenueCents - b.knownCogsCents,
    grossMarginPct:
      complete && b.revenueCents > 0
        ? ((b.revenueCents - b.knownCogsCents) / b.revenueCents) * 100
        : null,
  };
}
function deliveryRow(s, m) {
  const order = s.orders.find((o) => o.id === m.relatedId);
  const stock = s.stock.find((i) => i.id === m.stockId),
    line = stock && order?.lines.find((l) => l.productId === stock.productId);
  if (!line || !Number.isSafeInteger(-m.delta) || m.delta >= 0) return null;
  return {
    orderId: order.id,
    orderNumber: order.number,
    productId: line.productId,
    sku: line.sku,
    name: line.name,
    quantity: -m.delta,
    revenueCents: -m.delta * line.priceCents,
    costCents: known(m.costCents) ? m.costCents : null,
  };
}
export function buildFinancialReport(s, { from, to, group = "day" }) {
  if (!validDate(from) || !validDate(to) || from > to)
    fail("Enter a valid report date range.");
  if (!["day", "month"].includes(group)) fail("Invalid report grouping.");
  const inRange = (d) => d >= from && d <= to;
  const groups = new Map(),
    orders = new Map(),
    products = new Map(),
    totals = bucket();
  const part = (key, map, fields, create = bucket) => {
    if (!map.has(key)) map.set(key, { ...create(), ...fields });
    return map.get(key);
  };
  const period = (d) =>
    part(
      group === "month" ? d.slice(0, 7) : d,
      groups,
      { period: group === "month" ? d.slice(0, 7) : d },
      () => ({
        ...bucket(),
        customerCashCents: 0,
        supplierCashCents: 0,
        manualCashCents: 0,
        periodExpenseCents: 0,
        inventoryLossCents: 0,
        productionLossCents: 0,
        unknownLosses: 0,
      }),
    );
  for (const m of s.movements.filter((m) => m.reason === "delivery")) {
    const d = businessDay(m.createdAt);
    if (!inRange(d)) continue;
    const row = deliveryRow(s, m),
      p = period(d);
    addDelivery(totals, row);
    addDelivery(p, row);
    if (row) {
      addDelivery(
        part(row.orderId, orders, { orderNumber: row.orderNumber }),
        row,
      );
      addDelivery(
        part(row.productId, products, { sku: row.sku, name: row.name }),
        row,
      );
    }
  }
  let customerCashCents = 0,
    supplierCashCents = 0,
    manualCashCents = 0,
    periodExpenseCents = 0,
    inventoryLossCents = 0,
    productionLossCents = 0,
    unknownLosses = 0;
  for (const p of s.payments) {
    if (inRange(p.date)) {
      customerCashCents += p.amountCents;
      period(p.date).customerCashCents += p.amountCents;
    }
  }
  for (const p of supplierPaymentsOf(s)) {
    if (inRange(p.date)) {
      supplierCashCents += p.amountCents;
      period(p.date).supplierCashCents += p.amountCents;
    }
  }
  const expensesByCategory = {};
  function periodExpense(d, category, amount) {
    periodExpenseCents += amount;
    period(d).periodExpenseCents += amount;
    expensesByCategory[category] = (expensesByCategory[category] || 0) + amount;
  }
  for (const e of s.expenses) {
    if (!inRange(e.date)) continue;
    manualCashCents += e.amountCents;
    period(e.date).manualCashCents += e.amountCents;
    // Job-input expenses are capitalized through reviewed production; late job costs are not capitalized twice.
    if (!e.jobId || e.costTreatment === "late-job")
      periodExpense(
        e.date,
        e.costTreatment === "late-job" ? "Late production cost" : e.category,
        e.amountCents,
      );
  }
  for (const r of purchaseReceiptsOf(s)) {
    // Service acceptance is accrual by actual recorded acceptance timestamp, not payment date.
    const d = businessDay(r.createdAt);
    if (!inRange(d)) continue;
    for (const l of r.lines)
      if (l.costTreatment === "late-job")
        periodExpense(d, "Late outsourced service", l.amountCents);
  }
  // Negative manual stock adjustments consume inventory value; positive adjustments/opening entries are not sales or cash.
  for (const m of s.movements.filter(
    (m) => m.reason === "adjustment" && m.delta < 0,
  )) {
    const d = businessDay(m.createdAt);
    if (!inRange(d)) continue;
    const p = period(d);
    if (known(m.costCents)) {
      inventoryLossCents += m.costCents;
      p.inventoryLossCents += m.costCents;
    } else {
      unknownLosses++;
      p.unknownLosses++;
    }
  }
  for (const j of s.jobs.filter(
    (j) => j.stage === "completed" && j.receivedQuantity === 0,
  )) {
    const d = businessDay(j.completedAt);
    if (!inRange(d)) continue;
    const p = period(d);
    if (known(j.costSnapshot?.totalCents)) {
      productionLossCents += j.costSnapshot.totalCents;
      p.productionLossCents += j.costSnapshot.totalCents;
    } else {
      unknownLosses++;
      p.unknownLosses++;
    }
  }
  const currentInventory = s.stock.map(inventoryValuation),
    unknownStock = currentInventory.filter((i) => i.valueCents === null);
  const currentJobs = s.jobs.map((j) => jobCostProjection(s, j));
  // Current balances, not reconstructed historical balances as-of the end of the date filter.
  const receivables = s.orders
    .filter((o) => ["confirmed", "delivered"].includes(o.status))
    .map((o) => {
      const paidCents = sum(
          s.payments.filter((p) => p.orderId === o.id),
          (p) => p.amountCents,
        ),
        deliveredCents = sum(o.lines, (l) => l.delivered * l.priceCents);
      return {
        orderNumber: o.number,
        customer:
          s.customers.find((c) => c.id === o.customerId)?.name ||
          "Unknown customer",
        dueDate: o.dueDate,
        totalCents: o.totalCents,
        deliveredCents,
        paidCents,
        commitmentDueCents: o.totalCents - paidCents,
        receivableCents: Math.max(0, deliveredCents - paidCents),
        advanceCents: Math.max(0, paidCents - deliveredCents),
      };
    });
  const payables = purchasesOf(s)
    .filter((p) => ["ordered", "partial", "received"].includes(p.status))
    .map((p) => {
      const v = purchaseProjection(s, p);
      return {
        number: p.number,
        supplier:
          s.suppliers.find((x) => x.id === p.supplierId)?.name ||
          "Unknown supplier",
        dueDate: p.dueDate,
        totalCents: p.totalCents,
        receivedCents: v.receivedCents,
        paidCents: v.paidCents,
        commitmentDueCents: v.outstandingCents,
        payableCents: Math.max(0, v.receivedBalanceCents),
        advanceCents: Math.max(0, -v.receivedBalanceCents),
      };
    });
  const completedUnvalued = currentJobs.filter(
    (j) => j.stage === "completed" && j.frozen?.totalCents == null,
  ).length;
  const f = finish(totals);
  // Suppress operating estimate if delivery or loss costs are missing or completed production in the selected period lacks a reviewed cost.
  const unvaluedPeriodJobs = s.jobs.filter(
    (j) =>
      j.stage === "completed" &&
      inRange(businessDay(j.completedAt)) &&
      !known(j.costSnapshot?.totalCents),
  ).length;
  const operatingEstimateCents =
    f.grossProfitCents === null || unknownLosses || unvaluedPeriodJobs
      ? null
      : f.grossProfitCents -
        periodExpenseCents -
        inventoryLossCents -
        productionLossCents;
  return {
    from,
    to,
    group,
    generatedAt: new Date().toISOString(),
    summary: {
      ...f,
      customerCashCents,
      supplierCashCents,
      manualCashCents,
      netCashCents: customerCashCents - supplierCashCents - manualCashCents,
      periodExpenseCents,
      inventoryLossCents,
      productionLossCents,
      unknownLosses,
      unvaluedPeriodJobs,
      operatingEstimateCents,
    },
    periods: [...groups.values()]
      .sort((a, b) => a.period.localeCompare(b.period))
      .map((p) => ({
        ...finish(p),
        netCashCents:
          p.customerCashCents - p.supplierCashCents - p.manualCashCents,
      })),
    orders: [...orders.values()].map(finish),
    products: [...products.values()].map(finish),
    expenseCategories: Object.entries(expensesByCategory).map(
      ([category, amountCents]) => ({ category, amountCents }),
    ),
    inventory: {
      knownValueCents: sum(
        currentInventory.filter((i) => known(i.valueCents)),
        (i) => i.valueCents,
      ),
      unknownItems: unknownStock.length,
      totalCents: unknownStock.length
        ? null
        : sum(currentInventory, (i) => i.valueCents),
      items: currentInventory,
    },
    production: { completedUnvalued, jobs: currentJobs },
    receivables,
    payables,
    balances: {
      receivableCents: sum(receivables, (r) => r.receivableCents),
      customerAdvancesCents: sum(receivables, (r) => r.advanceCents),
      customerCommitmentsCents: sum(receivables, (r) => r.commitmentDueCents),
      payableCents: sum(payables, (p) => p.payableCents),
      supplierAdvancesCents: sum(payables, (p) => p.advanceCents),
      supplierCommitmentsCents: sum(payables, (p) => p.commitmentDueCents),
    },
  };
}
