// Per-stock moving weighted average: retain total value in integer paisa, not rounded unit prices.
import { randomUUID, createHash } from "node:crypto";
import { purchaseReceiptsOf, purchasesOf } from "./purchasing.js";
const sum = (a, f) => a.reduce((n, x) => n + f(x), 0);
const fail = (message, status = 400) => {
  const e = new Error(message);
  e.status = status;
  throw e;
};
const known = (v) => Number.isSafeInteger(v) && v >= 0;
const mills = (q) => Math.round(q * 1000);
const MAX_VALUE = 100000000000;
function bounded(v) {
  if (!known(v) || v > MAX_VALUE)
    fail("Inventory or production value exceeds supported limit.", 409);
  return v;
}
function proportional(value, qty, total) {
  if (
    !known(value) ||
    !Number.isSafeInteger(qty) ||
    !Number.isSafeInteger(total) ||
    qty < 0 ||
    total <= 0 ||
    qty > total
  )
    fail("Invalid stock valuation.", 409);
  return Number(
    (BigInt(value) * BigInt(qty) + BigInt(Math.floor(total / 2))) /
      BigInt(total),
  );
}
export function extendedCost(qty, unitCents) {
  const q = mills(qty);
  if (!Number.isSafeInteger(q) || q < 0 || !known(unitCents))
    fail("Invalid cost.");
  return bounded(Number((BigInt(q) * BigInt(unitCents) + 500n) / 1000n));
}
export function stockValue(item, quantity = item.quantity) {
  if (quantity === 0) return 0;
  return known(item.costValueCents) ? item.costValueCents : null;
}
// Called inside the same atomic workspace mutation, before the quantity changes.
export function valueMovement(item, delta, incomingCents = null) {
  const before = mills(item.quantity),
    change = mills(delta),
    next = before + change;
  const value = stockValue(item);
  let movementCostCents = null,
    nextValueCents = null;
  if (change > 0) {
    movementCostCents = known(incomingCents) ? bounded(incomingCents) : null;
    nextValueCents =
      value === null || movementCostCents === null
        ? null
        : bounded(value + movementCostCents);
  } else if (value !== null) {
    movementCostCents = proportional(value, -change, before);
    nextValueCents = value - movementCostCents;
  }
  if (next === 0) nextValueCents = 0;
  item.costValueCents = nextValueCents;
  return { costCents: movementCostCents, stockValueCents: nextValueCents };
}
export function inventoryValuation(item) {
  const total = stockValue(item);
  return {
    stockId: item.id,
    code: item.code,
    name: item.name,
    kind: item.kind,
    unit: item.unit,
    quantity: item.quantity,
    valueCents: total,
    averageUnitCents:
      total === null || !item.quantity ? null : total / item.quantity,
    openingCostAt: item.openingCostAt || null,
  };
}
export function setOpeningCost(s, b, parseMoney) {
  const item = s.stock.find((x) => x.id === b.stockId);
  if (!item) fail("Stock item not found.", 404);
  if (item.quantity <= 0)
    fail("Opening valuation requires positive on-hand stock.", 409);
  if (stockValue(item) !== null)
    fail(
      "Current stock is already valued. Opening cost cannot overwrite a known pool.",
      409,
    );
  if (
    typeof b.expectedQuantity !== "number" ||
    b.expectedQuantity !== item.quantity
  )
    fail("Stock quantity changed. Refresh before valuing.", 409);
  const unitCents = parseMoney(b.unitCost, "opening unit cost");
  const note = typeof b.note === "string" ? b.note.trim() : "";
  if (!note || note.length > 250)
    fail("Enter a valuation basis (invoice, count or verified estimate).");
  item.costValueCents = extendedCost(item.quantity, unitCents);
  item.openingCostAt = new Date().toISOString();
  // Audit event is append-only and preserves the quantity, basis and exact total without rewriting old movements.
  s.valuationEntries ??= [];
  if (s.valuationEntries.length >= 10000)
    fail("Valuation entry workspace limit reached.", 409);
  const x = {
    id: randomUUID(),
    createdAt: item.openingCostAt,
    stockId: item.id,
    quantity: item.quantity,
    unitCents,
    totalCents: item.costValueCents,
    note,
  };
  s.valuationEntries.push(x);
  return x;
}
export function jobCostReview(s, j) {
  const issues = s.movements.filter(
    (m) => m.reason === "material issue" && m.relatedId === j.id,
  );
  const expenses = s.expenses.filter(
    (e) => e.jobId === j.id && e.costTreatment !== "late-job",
  );
  const serviceLines = purchaseReceiptsOf(s).flatMap((r) =>
    r.lines
      .filter((l) => l.jobId === j.id && l.costTreatment !== "late-job")
      .map((l) => ({ ...l, receiptId: r.id })),
  );
  const missing = issues.filter((m) => !known(m.costCents));
  const materialCents = sum(
    issues.filter((m) => known(m.costCents)),
    (m) => m.costCents,
  );
  const expenseCents = sum(expenses, (e) => e.amountCents),
    serviceCents = sum(serviceLines, (l) => l.amountCents);
  const openServicePurchases = purchasesOf(s)
    .filter(
      (p) =>
        !["received", "cancelled"].includes(p.status) &&
        p.lines.some((l) => l.jobId === j.id),
    )
    .map((p) => p.number);
  // ID/amount snapshot invalidates approval when any related costs, receipts or QC change.
  const signature = createHash("sha256")
    .update(
      JSON.stringify([
        issues.map((m) => [m.id, m.costCents ?? null]),
        expenses.map((e) => [e.id, e.amountCents]),
        serviceLines.map((l) => [l.receiptId, l.lineId, l.amountCents]),
        openServicePurchases,
        j.qc?.at,
        j.qc?.accepted,
        j.qc?.rejected,
        j.qc?.rework,
      ]),
    )
    .digest("hex");
  const valid = !!j.costApproval && j.costApproval.signature === signature;
  const breakdown = {};
  for (const e of expenses)
    breakdown[e.category] = (breakdown[e.category] || 0) + e.amountCents;
  return {
    materialCents,
    expenseCents,
    serviceCents,
    manualBreakdown: breakdown,
    unknownMaterialIssues: missing.length,
    openServicePurchases,
    signature,
    approved: valid,
    approvedTotalCents: valid ? j.costApproval.totalCents : null,
    historicalIssueCostCents: valid
      ? j.costApproval.historicalIssueCostCents
      : null,
  };
}
export function approveJobCost(s, b, parseMoney) {
  const j = s.jobs.find((x) => x.id === b.id);
  if (!j) fail("Production job not found.", 404);
  if (j.stage !== "qc" || !j.qc || j.qc.rework !== 0)
    fail("Record final QC with zero rework first.", 409);
  if (b.reviewed !== true)
    fail("Confirm all costs are recorded and not duplicated.");
  const review = jobCostReview(s, j);
  if (review.openServicePurchases.length)
    fail("Resolve open service purchases before approving job cost.", 409);
  const historicalIssueCostCents = review.unknownMaterialIssues
    ? parseMoney(b.historicalIssueCost, "verified historical material cost")
    : 0;
  const basis = typeof b.basis === "string" ? b.basis.trim() : "";
  if (!basis || basis.length > 250) fail("Enter the cost review basis.");
  j.costApproval = {
    signature: review.signature,
    approvedAt: new Date().toISOString(),
    basis,
    historicalIssueCostCents,
    materialCents: review.materialCents,
    expenseCents: review.expenseCents,
    serviceCents: review.serviceCents,
    totalCents: bounded(
      review.materialCents +
        historicalIssueCostCents +
        review.expenseCents +
        review.serviceCents,
    ),
  };
  return j;
}
export function freezeJobCost(s, j) {
  const review = jobCostReview(s, j);
  const total = review.approved ? review.approvedTotalCents : null;
  j.costSnapshot = {
    at: new Date().toISOString(),
    totalCents: total,
    accepted: j.qc.accepted,
    rejected: j.qc.rejected,
    materialCents: review.materialCents,
    expenseCents: review.expenseCents,
    serviceCents: review.serviceCents,
    historicalIssueCostCents: review.approved
      ? review.historicalIssueCostCents
      : null,
  };
  return total;
}
export function jobCostProjection(s, j) {
  const r = jobCostReview(s, j),
    { signature, ...review } = r;
  const frozen = j.costSnapshot ?? null;
  return {
    id: j.id,
    number: j.number,
    productId: j.productId,
    stage: j.stage,
    quantity: j.quantity,
    accepted: j.qc?.accepted ?? null,
    ...review,
    frozen,
    unitCostCents:
      frozen && frozen.totalCents !== null && frozen.accepted > 0
        ? frozen.totalCents / frozen.accepted
        : null,
  };
}
