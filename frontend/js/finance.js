import { api, element } from "./api.js";
const $ = (id) => document.getElementById(id),
  n = (tag, cls, txt) => element(tag, cls, txt);
const amount = (c) =>
  c === null || c === undefined
    ? "Unknown"
    : new Intl.NumberFormat("en-NP", {
        style: "currency",
        currency: "NPR",
        maximumFractionDigits: 2,
      }).format(c / 100);
const unit = (c) =>
  c == null
    ? "Unknown"
    : new Intl.NumberFormat("en-NP", {
        style: "currency",
        currency: "NPR",
        maximumFractionDigits: 4,
      }).format(c / 100);
const pct = (v) => (v == null ? "—" : v.toFixed(1) + "%");
const date = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kathmandu",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const now = () => {
  const f = Object.fromEntries(
    date.formatToParts(new Date()).map((x) => [x.type, x.value]),
  );
  return f.year + "-" + f.month + "-" + f.day;
};
let result = null;
function message(text, err = false) {
  $("status").textContent = text;
  $("status").className = err ? "error" : "";
}
const paragraph = (t) => n("p", "report-note", t);
function kpi(label, value, incomplete = false) {
  const e = n("div", "finance-kpi" + (incomplete ? " incomplete" : ""));
  e.append(n("span", "", label), n("strong", "", value));
  return e;
}
function cards(items) {
  const d = n("div", "finance-kpis");
  for (const [label, value, unknown] of items)
    d.append(kpi(label, value, unknown));
  return d;
}
function section(title, headers, rows, note = "") {
  const panel = n("section", "panel report-panel");
  panel.append(n("h2", "", title));
  if (note) panel.append(paragraph(note));
  if (!rows.length) {
    panel.append(paragraph("No records in this selection."));
    return panel;
  }
  const wrap = n("div", "report-table-wrap"),
    table = n("table", "finance-table"),
    head = n("thead"),
    tr = n("tr"),
    body = n("tbody");
  for (const label of headers) {
    const th = n("th", "", label);
    th.scope = "col";
    tr.append(th);
  }
  head.append(tr);
  for (const row of rows) {
    const r = n("tr");
    for (const cell of row) r.append(n("td", "", String(cell ?? "—")));
    body.append(r);
  }
  table.append(head, body);
  wrap.append(table);
  panel.append(wrap);
  return panel;
}
function render(r) {
  const root = $("report"),
    s = r.summary;
  root.replaceChildren();
  const head = n("header", "report-head");
  head.append(
    n("h1", "", "B I S · Financial report"),
    n(
      "p",
      "",
      r.from +
        " to " +
        r.to +
        " · Nepal business dates · " +
        (r.group === "day" ? "Daily" : "Monthly"),
    ),
  );
  if (r.demo) head.append(n("div", "demo-mark", "DEMO — SAMPLE REPORT ONLY"));
  head.append(
    paragraph(
      "Management estimate; not a statutory accounting report or tax filing. Current balances and stock valuation below are as of report generation, not historical balances at the range end.",
    ),
  );
  root.append(
    head,
    cards([
      ["Delivered sales revenue", amount(s.revenueCents)],
      ["Cost of goods sold", amount(s.cogsCents), s.cogsCents === null],
      ["Gross profit", amount(s.grossProfitCents), s.grossProfitCents === null],
      ["Gross margin", pct(s.grossMarginPct)],
      ["Period expenses", amount(s.periodExpenseCents)],
      [
        "Inventory / production losses",
        amount(s.inventoryLossCents + s.productionLossCents) +
          (s.unknownLosses ? " + unknown" : ""),
      ],
      [
        "Estimated operating result",
        amount(s.operatingEstimateCents),
        s.operatingEstimateCents === null,
      ],
      ["Known delivered subset gross", amount(s.knownSubsetGrossCents)],
    ]),
  );
  if (
    s.unknownCostLines ||
    s.unmatchedLines ||
    s.unknownLosses ||
    s.unvaluedPeriodJobs
  )
    root.append(
      n(
        "p",
        "report-warning",
        "Incomplete cost data: " +
          s.unknownCostLines +
          " delivery line(s) lack cost, " +
          s.unmatchedLines +
          " unmatched movement(s), " +
          s.unknownLosses +
          " unknown loss(es), " +
          s.unvaluedPeriodJobs +
          " completed job(s) without reviewed cost. Unknown costs are not zero; overall profit is suppressed where incomplete.",
      ),
    );
  root.append(
    n("h2", "", "Cash flow"),
    cards([
      ["Customer payments", amount(s.customerCashCents)],
      ["Supplier payments", amount(s.supplierCashCents)],
      ["Manual cash expenses", amount(s.manualCashCents)],
      ["Net recorded cash movement", amount(s.netCashCents)],
    ]),
    paragraph(
      "Cash flow records money movements, including advances. No bank balance or opening cash balance is inferred.",
    ),
  );
  const periodHeaders = [
    "Period",
    "Delivered revenue",
    "COGS",
    "Gross profit",
    "Customer cash",
    "Supplier cash",
    "Manual cash",
    "Net cash",
  ];
  root.append(
    section(
      "Period breakdown",
      periodHeaders,
      r.periods.map((p) => [
        p.period,
        amount(p.revenueCents),
        amount(p.cogsCents),
        amount(p.grossProfitCents),
        amount(p.customerCashCents),
        amount(p.supplierCashCents),
        amount(p.manualCashCents),
        amount(p.netCashCents),
      ]),
    ),
  );
  const profitHeaders = [
    "Record",
    "Delivered qty",
    "Revenue",
    "COGS",
    "Gross profit",
    "Gross margin",
    "Unpriced lines",
  ];
  const profitRow = (label, p) => [
    label,
    p.quantity,
    amount(p.revenueCents),
    amount(p.cogsCents),
    amount(p.grossProfitCents),
    pct(p.grossMarginPct),
    p.unknownCostLines,
  ];
  root.append(
    section(
      "Order profitability",
      profitHeaders,
      r.orders.map((p) => profitRow(p.orderNumber, p)),
    ),
    section(
      "Product profitability",
      profitHeaders,
      r.products.map((p) => profitRow(p.sku + " · " + p.name, p)),
    ),
    section(
      "Period expenses by category",
      ["Category", "Amount"],
      r.expenseCategories.map((e) => [e.category, amount(e.amountCents)]),
      "Excludes capitalized job inputs and supplier cash payments; includes late job costs. Manual expenses are assumed paid on recorded date.",
    ),
  );
  root.append(
    n("h2", "", "Current receivables & payables"),
    cards([
      ["Delivered receivables", amount(r.balances.receivableCents)],
      ["Customer advances", amount(r.balances.customerAdvancesCents)],
      ["Received supplier payable", amount(r.balances.payableCents)],
      ["Supplier advances", amount(r.balances.supplierAdvancesCents)],
      ["Customer commitment due", amount(r.balances.customerCommitmentsCents)],
      ["Supplier commitment due", amount(r.balances.supplierCommitmentsCents)],
    ]),
    section(
      "Customer balances",
      [
        "Order",
        "Customer",
        "Due date",
        "Committed",
        "Delivered",
        "Paid",
        "Commitment due",
        "Receivable",
        "Advance",
      ],
      r.receivables.map((x) => [
        x.orderNumber,
        x.customer,
        x.dueDate,
        amount(x.totalCents),
        amount(x.deliveredCents),
        amount(x.paidCents),
        amount(x.commitmentDueCents),
        amount(x.receivableCents),
        amount(x.advanceCents),
      ]),
    ),
    section(
      "Supplier balances",
      [
        "Purchase",
        "Supplier",
        "Expected date",
        "Committed",
        "Received",
        "Paid",
        "Commitment due",
        "Payable",
        "Advance",
      ],
      r.payables.map((x) => [
        x.number,
        x.supplier,
        x.dueDate,
        amount(x.totalCents),
        amount(x.receivedCents),
        amount(x.paidCents),
        amount(x.commitmentDueCents),
        amount(x.payableCents),
        amount(x.advanceCents),
      ]),
    ),
  );
  root.append(
    n("h2", "", "Current inventory & production"),
    cards([
      ["Known inventory value", amount(r.inventory.knownValueCents)],
      [
        "Total inventory value",
        amount(r.inventory.totalCents),
        r.inventory.totalCents === null,
      ],
      ["Unvalued stock items", String(r.inventory.unknownItems)],
      [
        "Completed jobs with unknown cost",
        String(r.production.completedUnvalued),
      ],
    ]),
    section(
      "Stock valuation",
      ["Code / item", "Quantity", "Weighted unit cost", "Value"],
      r.inventory.items.map((i) => [
        i.code + " · " + i.name,
        i.quantity + " " + i.unit,
        i.quantity === 0 ? "—" : unit(i.averageUnitCents),
        amount(i.valueCents),
      ]),
    ),
    section(
      "Production costs",
      [
        "Job",
        "Stage",
        "Known material",
        "Manual costs",
        "Services",
        "Unpriced issues",
        "Frozen cost",
        "Unit cost",
      ],
      r.production.jobs.map((j) => [
        j.number,
        j.stage,
        amount(j.materialCents),
        amount(j.expenseCents),
        amount(j.serviceCents),
        j.unknownMaterialIssues,
        amount(j.frozen?.totalCents),
        unit(j.unitCostCents),
      ]),
    ),
  );
  root.append(
    paragraph(
      "Revenue is recognized here on recorded delivery, at the saved order-line price. COGS uses the cost of stock at dispatch. Approved job costs are frozen on completion; no retrospective cost rewrite. Taxes, full double-entry accounting, refunds, depreciation and bank reconciliation are outside this release.",
    ),
  );
  root.hidden = false;
  $("export").hidden = false;
  $("print").hidden = false;
}
function setPreset() {
  const today = now(),
    mode = $("preset").value;
  if (mode === "today") {
    $("from").value = today;
    $("to").value = today;
    $("group").value = "day";
  }
  if (mode === "month") {
    $("from").value = today.slice(0, 7) + "-01";
    $("to").value = today;
    $("group").value = "day";
  }
}
async function load() {
  $("apply").disabled = true;
  $("export").disabled = true;
  $("print").disabled = true;
  message("Loading report…");
  try {
    result = await api(
      "/api/admin/operations/finance/report?" +
        new URLSearchParams({
          from: $("from").value,
          to: $("to").value,
          group: $("group").value,
        }),
      { cache: "no-store" },
    );
    render(result);
    message("");
    $("export").disabled = false;
    $("print").disabled = false;
  } catch (e) {
    result = null;
    $("report").hidden = true;
    $("export").hidden = true;
    $("print").hidden = true;
    message(e.message, true);
  } finally {
    $("apply").disabled = false;
  }
}
function csvCell(v) {
  if (v === null || v === undefined) return '"Unknown"';
  if (typeof v === "number") return String(v);
  let s = String(v);
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
function exportCsv(r) {
  const rows = [
    ["Section", "Record", "Metric", "Value", "Unit"],
    ["Report", "Date range", "From", r.from, "date"],
    ["Report", "Date range", "Through", r.to, "date"],
    ["Report", "Mode", "Demo", r.demo ? "Yes" : "No", "text"],
  ];
  function append(section, id, obj, keys) {
    for (const k of keys) {
      if (!(k in obj)) continue;
      const v = obj[k];
      rows.push([
        section,
        id,
        k,
        v == null ? null : k.endsWith("Cents") ? v / 100 : v,
        k.endsWith("Cents") ? "NPR" : k.endsWith("Pct") ? "percent" : "value",
      ]);
    }
  }
  const sales = [
    "quantity",
    "revenueCents",
    "cogsCents",
    "grossProfitCents",
    "grossMarginPct",
    "knownRevenueCents",
    "knownCogsCents",
    "unknownCostLines",
    "unmatchedLines",
  ];
  append("Summary", "Selected period", r.summary, Object.keys(r.summary));
  for (const p of r.periods)
    append("Period", p.period, p, [
      ...sales,
      "customerCashCents",
      "supplierCashCents",
      "manualCashCents",
      "netCashCents",
      "periodExpenseCents",
      "inventoryLossCents",
      "productionLossCents",
    ]);
  for (const p of r.orders) append("Order", p.orderNumber, p, sales);
  for (const p of r.products)
    append("Product", p.sku + " · " + p.name, p, sales);
  for (const p of r.expenseCategories)
    append("Period expense", p.category, p, ["amountCents"]);
  append(
    "Current balances",
    "As of generation",
    r.balances,
    Object.keys(r.balances),
  );
  for (const x of r.receivables)
    append("Customer balance", x.orderNumber + " · " + x.customer, x, [
      "dueDate",
      "totalCents",
      "deliveredCents",
      "paidCents",
      "commitmentDueCents",
      "receivableCents",
      "advanceCents",
    ]);
  for (const x of r.payables)
    append("Supplier balance", x.number + " · " + x.supplier, x, [
      "dueDate",
      "totalCents",
      "receivedCents",
      "paidCents",
      "commitmentDueCents",
      "payableCents",
      "advanceCents",
    ]);
  for (const x of r.inventory.items)
    append("Current stock", x.code + " · " + x.name, x, [
      "quantity",
      "averageUnitCents",
      "valueCents",
    ]);
  for (const j of r.production.jobs)
    append(
      "Production cost",
      j.number,
      { ...j, frozenCostCents: j.frozen?.totalCents ?? null },
      [
        "stage",
        "materialCents",
        "expenseCents",
        "serviceCents",
        "unknownMaterialIssues",
        "frozenCostCents",
        "unitCostCents",
      ],
    );
  const blob = new Blob(
    ["\ufeff" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n")],
    { type: "text/csv;charset=utf-8" },
  );
  const url = URL.createObjectURL(blob),
    a = n("a");
  a.href = url;
  a.download = "BIS-financial-report-" + r.from + "-" + r.to + ".csv";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$("preset").addEventListener("change", setPreset);
for (const id of ["from", "to"])
  $(id).addEventListener("change", () => {
    $("preset").value = "custom";
  });
$("filters").addEventListener("submit", (e) => {
  e.preventDefault();
  load();
});
$("export").addEventListener("click", () => {
  if (result) exportCsv(result);
});
$("print").addEventListener("click", () => {
  if (result) window.print();
});
try {
  const session = await api("/api/admin/session", { cache: "no-store" });
  if (
    !session.authenticated ||
    session.mustChangePassword ||
    !["owner", "finance"].includes(session.role)
  )
    throw new Error("Finance permission required. Sign in to Operations.");
  $("controls").hidden = false;
  setPreset();
  await load();
} catch (e) {
  message(e.message, true);
}
