import { api, element } from "./api.js";
import { purchasingView } from "./purchasing.js";
import { costingView } from "./costing.js";
import { roleLabel, moduleAccess, staffView } from "./staff.js";
const $ = (s) => document.getElementById(s);
const n = (tag, cls, txt) => element(tag, cls, txt);
let state = null,
  token = null,
  role = null,
  current = "Dashboard",
  query = "",
  inquiry = null,
  submitAction = null,
  busy = false,
  sessionInfo = null,
  staffData = null;
const today = () => new Date().toISOString().slice(0, 10);
const upcoming = () =>
  new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
const money = (c) =>
  new Intl.NumberFormat("en-NP", {
    style: "currency",
    currency: "NPR",
    maximumFractionDigits: 2,
  }).format((c ?? 0) / 100);
const price = (c) => ((c ?? 0) / 100).toFixed(2);
const get = (arr, id) => arr?.find((x) => x.id === id);
const productName = (id) => {
  const p = get(state.products, id);
  return p
    ? [p.sku, p.name, p.size, p.color].filter(Boolean).join(" · ")
    : "Unknown SKU";
};
const customerName = (id) =>
  get(state.customers, id)?.name || "Unknown customer";
const supplierName = (id) => get(state.suppliers, id)?.name || "—";
const stateLabel = (s) =>
  ({
    quote: "Quotation",
    confirmed: "Confirmed",
    delivered: "Delivered",
    cancelled: "Cancelled",
    "in-house": "In-house",
    outsourced: "Outsourced",
    planned: "Planned",
    qc: "Quality control",
    completed: "Completed",
    bulk: "Bulk made-to-order",
  })[s] ||
  String(s ?? "")
    .replaceAll("-", " ")
    .replace(/^./, (c) => c.toUpperCase());
const pill = (s) =>
  n(
    "span",
    "pill " +
      (["cancelled", "rejected"].includes(s)
        ? "error"
        : ["quote", "planned", "qc"].includes(s)
          ? "warn"
          : ["delivered", "completed", "confirmed"].includes(s)
            ? ""
            : "neutral"),
    stateLabel(s),
  );
const btn = (text, fn, cls = "") => {
  const b = n("button", cls, text);
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
};
const msg = (text = "", err = false) => {
  const el = $("status");
  el.textContent = text;
  el.className = err ? "error" : "";
};
const owner = () => role === "owner";
const financeAccess = () => owner() || role === "finance";
const inventoryAccess = () => owner() || role === "inventory";
const salesAccess = () => owner() || role === "sales";
const actions = (...buttons) => {
  const d = n("div", "actions");
  d.append(...buttons.filter(Boolean));
  return d;
};
const cell = (...items) => {
  const d = n("div");
  items.forEach((item, i) =>
    d.append(
      item instanceof Node
        ? item
        : n("div", i ? "subtle" : "strong", String(item ?? "")),
    ),
  );
  return d;
};
const productOptions = () =>
  state.products.map((p) => [p.id, productName(p.id)]);
const orderOptions = () =>
  state.orders
    .filter((o) => ["confirmed", "delivered"].includes(o.status))
    .map((o) => [
      o.id,
      o.number +
        " · " +
        customerName(o.customerId) +
        " · " +
        money(o.outstandingCents) +
        " due",
    ]);
const jobOptions = () =>
  state.jobs
    .filter((j) => j.stage !== "cancelled")
    .map((j) => [j.id, j.number + " · " + productName(j.productId)]);
const matching = (rows, fields) => {
  if (!query.trim()) return rows;
  const q = query.toLowerCase();
  return rows.filter((r) => fields(r).join(" ").toLowerCase().includes(q));
};
const config = {
  Dashboard: [
    "Production overview",
    "Track order commitments, manufacturing progress and financial activity.",
  ],
  Customers: ["Customers", "Manage customer records and review their orders."],
  Products: [
    "Products & SKUs",
    "Manage operational product variants separately from the public catalogue.",
  ],
  Orders: [
    "Quotations & sales orders",
    "Retail, wholesale and bulk made-to-order.",
  ],
  Production: [
    "Production projects",
    "In-house manufacturing and outsourced job cards.",
  ],
  Inventory: [
    "Inventory & materials",
    "Raw materials, finished stock and movement history.",
  ],
  Purchasing: [
    "Purchasing",
    "Purchase orders, goods and service receipts, supplier payments and balances.",
  ],
  Suppliers: ["Suppliers", "Material suppliers and outsourced manufacturers."],
  Costing: [
    "Costing",
    "Value inventory, review manufacturing costs and open financial reports.",
  ],
  Finance: [
    "Finance",
    "Record payments and expenses; monitor outstanding balances.",
  ],
  Reports: [
    "Reports",
    "Review operational activity and recorded financial totals.",
  ],
  Documents: [
    "Business documents",
    "Preview and print documents permitted for your role.",
  ],
  Staff: [
    "Staff administration",
    "Create named staff accounts, assign roles, reset passwords and review account history.",
  ],
};
async function load(announce = false) {
  try {
    state = await api("/api/admin/operations/state");
    role = state.role;
    $("role").textContent =
      (role === "production" && !sessionInfo?.username
        ? "Production staff"
        : roleLabel(role)) +
      (sessionInfo?.username ? " · " + sessionInfo.name : "");
    const allowed = moduleAccess(role);
    if (!allowed.includes(current)) current = "Dashboard";
    if (current === "Staff") staffData = await api("/api/admin/staff");
    $("modeBanner").hidden = state.mode === "live";
    $("modeBanner").textContent =
      state.mode === "local-demo"
        ? "LOCAL DEMO · Fictitious data only. Changes reset on restart. Public inquiries are disabled."
        : "DEMO DATABASE · Fictitious data only; do not enter real customer information.";
    $("inquiryLink").hidden = !salesAccess();
    buildNav();
    render();
    if (announce) msg("Updated.");
  } catch (e) {
    if (e.status === 401) {
      signedOut("Session expired. Sign in again.");
    } else msg(e.message, true);
    throw e;
  }
}
function buildNav() {
  const nav = $("nav");
  nav.replaceChildren();
  for (const name of moduleAccess(role)) {
    const b = btn(name, () => navigate(name), name === current ? "active" : "");
    b.setAttribute("aria-current", name === current ? "page" : "false");
    nav.append(b);
  }
}
async function navigate(name) {
  if (!moduleAccess(role).includes(name)) return;
  current = name;
  query = "";
  msg();
  buildNav();
  if (name === "Staff") {
    try {
      staffData = await api("/api/admin/staff");
    } catch (e) {
      if (e.status === 401) signedOut("Session expired. Sign in again.");
      else msg(e.message, true);
      return;
    }
  }
  if (current === name) render();
}
function table(headers, rows) {
  if (!rows.length) return n("div", "empty", "No records yet.");
  const wrap = n("div", "table-wrap"),
    t = n("table"),
    head = n("thead"),
    tr = n("tr"),
    body = n("tbody");
  headers.forEach((h) => tr.append(n("th", "", h)));
  head.append(tr);
  for (const row of rows) {
    const r = n("tr");
    row.forEach((v, i) => {
      const td = n(
        "td",
        i === row.length - 1 &&
          v instanceof Node &&
          v.classList.contains("actions")
          ? "actions"
          : "",
      );
      td.append(
        v instanceof Node ? v : document.createTextNode(String(v ?? "—")),
      );
      r.append(td);
    });
    body.append(r);
  }
  t.append(head, body);
  wrap.append(t);
  return wrap;
}
function panel(title, ...items) {
  const p = n("section", "panel");
  if (title) p.append(n("h2", "", title));
  p.append(...items);
  return p;
}
function toolbar(title, buttons = [], withSearch = true) {
  const bar = n("div", "toolbar"),
    group = n("div", "group");
  bar.append(n("h2", "", title));
  if (withSearch) {
    const f = n("input");
    f.type = "search";
    f.placeholder = "Search records";
    f.setAttribute("aria-label", "Search records");
    f.value = query;
    f.addEventListener("input", () => {
      query = f.value;
      renderListOnly();
    });
    group.append(f);
  }
  group.append(...buttons);
  bar.append(group);
  return bar;
}
let refreshList = null;
function renderListOnly() {
  if (refreshList) refreshList();
}
function listPanel(title, buttons, makeTable, search = true) {
  const p = panel(""),
    target = n("div");
  p.append(toolbar(title, buttons, search), target);
  refreshList = () => target.replaceChildren(makeTable());
  refreshList();
  return p;
}
function render() {
  $("pageTitle").textContent = config[current][0];
  $("subtitle").textContent = config[current][1];
  const el = $("content");
  el.replaceChildren();
  refreshList = null;
  const views = {
    Dashboard: dashboard,
    Customers: customers,
    Products: products,
    Orders: orders,
    Production: production,
    Inventory: inventory,
    Suppliers: suppliers,
    Purchasing: purchasing,
    Costing: costing,
    Finance: finance,
    Reports: reports,
    Documents: documents,
    Staff: staffAdministration,
  };
  el.append(views[current]());
}
function kpi(label, value) {
  const box = n("div", "kpi");
  box.append(n("div", "label", label), n("strong", "", String(value)));
  return box;
}
function dashboard() {
  const d = n("div"),
    k = n("div", "kpis"),
    s = state.summary;
  if (role === "sales") {
    k.append(
      kpi("Active orders", s.activeOrders),
      kpi("Quotations", s.quotations),
      kpi("Outstanding order payments", money(s.outstandingCents)),
    );
    return panel(
      "Sales overview",
      k,
      table(
        ["Order", "Customer", "Status", "Due"],
        state.orders
          .slice(-12)
          .reverse()
          .map((o) => [
            o.number,
            customerName(o.customerId),
            pill(o.status),
            o.dueDate,
          ]),
      ),
    );
  }
  if (role === "inventory") {
    k.append(
      kpi("Open purchases", s.purchasing.openPurchases),
      kpi("Low-stock items", s.lowStock),
      kpi(
        "Supplier commitments due",
        money(s.purchasing.supplierOutstandingCents),
      ),
    );
    return panel(
      "Inventory overview",
      k,
      table(
        ["Item", "Available", "Reorder threshold"],
        state.stock
          .filter((i) => i.quantity <= i.reorderLevel)
          .map((i) => [
            cell(i.code, i.name),
            i.quantity + " " + i.unit,
            i.reorderLevel + " " + i.unit,
          ]),
      ),
    );
  }
  if (financeAccess())
    k.append(
      kpi("Active orders", s.activeOrders),
      kpi("Units in production", s.unitsInProduction),
      kpi("Outstanding payments", money(s.outstandingCents)),
      kpi("Overdue orders", s.overdueOrders),
    );
  else
    k.append(
      kpi("Units in production", s.unitsInProduction),
      kpi(
        "Open jobs",
        state.jobs.filter((j) => !["completed", "cancelled"].includes(j.stage))
          .length,
      ),
    );
  const bars = panel("Production pipeline");
  const max = Math.max(1, ...s.pipeline.map((a) => a.quantity));
  if (!s.pipeline.length)
    bars.append(n("p", "subtle", "No active production jobs."));
  for (const p of s.pipeline) {
    const row = n("div", "bar-row"),
      track = n("div", "bar-track"),
      bar = n("div", "bar");
    bar.style.width = (p.quantity / max) * 100 + "%";
    track.append(bar);
    row.append(
      n("span", "", stateLabel(p.stage)),
      track,
      n("span", "strong", String(p.quantity)),
    );
    bars.append(row);
  }
  const open = state.jobs.filter(
    (j) => !["completed", "cancelled"].includes(j.stage),
  );
  const backlog = panel(
    "Active production jobs",
    table(
      ["Job / SKU", "Qty", "Stage", "Due"],
      open
        .slice(0, 12)
        .map((j) => [
          cell(j.number, productName(j.productId)),
          j.quantity,
          pill(j.stage),
          j.dueDate,
        ]),
    ),
  );
  const grid = n("div", "dashboard-grid");
  grid.append(bars, backlog);
  d.append(k, grid);
  if (financeAccess()) {
    const f = n("div", "kpis");
    f.append(
      kpi("Confirmed order value", money(s.bookedValueCents)),
      kpi("Cash received", money(s.cashReceivedCents)),
      kpi("Manual expenses", money(s.recordedExpensesCents)),
      kpi("Supplier payments", money(s.purchasing?.supplierPaidCents)),
      kpi(
        "Supplier commitments due",
        money(s.purchasing?.supplierOutstandingCents),
      ),
      kpi("Recorded cash difference", money(s.recordedCashDifferenceCents)),
    );
    d.append(
      f,
      n(
        "p",
        "subtle",
        "Cash difference is customer payments less manual expenses and supplier payments, not accounting profit. See Costing for inventory valuation and financial reports; this dashboard cash figure is not accounting profit.",
      ),
    );
  }
  return d;
}
function field(
  label,
  name,
  {
    value = "",
    type = "text",
    options = null,
    required = true,
    max = 120,
    min,
    step,
    full = false,
  } = {},
) {
  const l = n("label", full ? "full" : "", label);
  let f;
  if (options) {
    f = n("select");
    const blank = n("option", "", "Select…");
    blank.value = "";
    f.append(blank);
    for (const [v, t] of options) {
      const opt = n("option", "", t);
      opt.value = v;
      f.append(opt);
    }
    f.value = value;
  } else if (type === "textarea") {
    f = n("textarea");
    f.value = value;
    f.maxLength = max;
  } else {
    f = n("input");
    f.type = type;
    f.value = value;
    if (type === "text" || type === "email" || type === "tel")
      f.maxLength = max;
    if (min !== undefined) f.min = min;
    if (step !== undefined) f.step = step;
  }
  f.name = name;
  f.required = required;
  l.append(f);
  return l;
}
const opts = (values) => values.map((v) => [v, stateLabel(v)]);
const grid = () => n("div", "form-grid");
const val = (root, name) =>
  root.querySelector('[name="' + name + '"]')?.value ?? "";
const values = (root, names) =>
  Object.fromEntries(names.map((name) => [name, val(root, name)]));
function openEditor(title, build, action, after = null, saveText = "Save") {
  $("dialogTitle").textContent = title;
  $("fields").replaceChildren();
  $("dialogError").textContent = "";
  $("saveButton").textContent = saveText;
  $("saveButton").hidden = false;
  submitAction = () => action($("fields"), after);
  build($("fields"));
  $("editor").showModal();
}
function viewDetail(title, build) {
  openEditor(title, build, async () => {});
  $("saveButton").hidden = true;
  submitAction = null;
}
function detail(fields) {
  const g = n("div", "detail-grid");
  for (const [name, value] of fields) {
    const p = n("div", "detail-cell");
    p.append(n("span", "subtle", name), n("strong", "", String(value ?? "—")));
    g.append(p);
  }
  return g;
}
async function perform(action, payload, after = null, close = true) {
  const result = await api("/api/admin/operations/actions/" + action, {
    method: "POST",
    headers: { "x-csrf-token": token },
    body: JSON.stringify(payload),
  });
  if (close && $("editor").open) $("editor").close();
  msg("Saved successfully.");
  await load();
  if (after) await after(result);
}
function confirmAction(label, action, payload) {
  openEditor(
    label,
    (root) =>
      root.append(
        n(
          "p",
          "",
          "Confirm this change. The server will check current records before saving.",
        ),
      ),
    () => perform(action, payload),
    null,
    "Confirm",
  );
}
function customerEditor(c = null, prefill = null) {
  openEditor(
    c ? "Edit customer" : "New customer",
    (r) => {
      const g = grid();
      const x = c || prefill || {};
      g.append(
        field("Name", "name", { value: x.name || "" }),
        field("Company", "company", {
          value: x.company || "",
          required: false,
        }),
        field("Email", "email", {
          type: "email",
          value: x.email || "",
          required: false,
          max: 254,
        }),
        field("Phone", "phone", {
          type: "tel",
          value: x.phone || "",
          required: false,
          max: 40,
        }),
        field("Address", "address", {
          value: x.address || "",
          required: false,
          max: 250,
          full: true,
        }),
        field("Notes", "notes", {
          type: "textarea",
          value: x.notes || "",
          required: false,
          max: 1000,
          full: true,
        }),
      );
      r.append(g);
    },
    async (r) => {
      const payload = values(r, [
        "name",
        "company",
        "email",
        "phone",
        "address",
        "notes",
      ]);
      if (c) payload.id = c.id;
      await perform(
        c ? "customer-update" : "customer-create",
        payload,
        (result) => {
          if (prefill && inquiry) {
            navigate("Orders");
            quoteEditor(null, inquiry, result.id);
          }
        },
      );
    },
  );
}
function customers() {
  return listPanel(
    "Customer records",
    [btn("New customer", () => customerEditor(), "primary")],
    () =>
      table(
        ["Name / company", "Contact", "Orders", "Actions"],
        matching(state.customers, (c) => [
          c.name,
          c.company,
          c.email,
          c.phone,
        ]).map((c) => [
          cell(c.name, c.company || ""),
          cell(c.email || "—", c.phone || ""),
          state.orders.filter((o) => o.customerId === c.id).length,
          actions(
            btn("Edit", () => customerEditor(c), "small"),
            btn(
              "History",
              () =>
                viewDetail(c.name, (r) =>
                  r.append(
                    detail([
                      ["Email", c.email],
                      ["Phone", c.phone],
                      ["Address", c.address],
                      ["Notes", c.notes],
                    ]),
                    panel(
                      "Order history",
                      table(
                        ["Order", "Status", "Amount"],
                        state.orders
                          .filter((o) => o.customerId === c.id)
                          .map((o) => [
                            o.number,
                            pill(o.status),
                            money(o.totalCents),
                          ]),
                      ),
                    ),
                  ),
                ),
              "small",
            ),
          ),
        ]),
      ),
  );
}
function productEditor(p = null) {
  openEditor(
    p ? "Edit SKU" : "New product SKU",
    (r) => {
      const g = grid();
      if (!p)
        g.append(
          field("SKU", "sku"),
          field("Size", "size", { required: false, max: 40 }),
          field("Colour", "color", { required: false, max: 50 }),
        );
      g.append(
        field("Name", "name", { value: p?.name || "" }),
        field("Default selling price (NPR)", "price", {
          type: "number",
          min: 0,
          step: ".01",
          value: p ? price(p.priceCents) : "0",
        }),
        field("Public catalogue ID (optional)", "catalogueId", {
          value: p?.catalogueId || "",
          required: false,
          max: 80,
          full: true,
        }),
      );
      r.append(g);
    },
    (r) =>
      perform(p ? "product-update" : "product-create", {
        ...values(r, ["sku", "name", "size", "color", "price", "catalogueId"]),
        ...(p ? { id: p.id } : {}),
      }),
  );
}
function products() {
  return listPanel(
    "Operational catalogue",
    owner() ? [btn("New SKU", () => productEditor(), "primary")] : [],
    () =>
      table(
        ["SKU / Product", "Size / colour", "Default price", "Stock", "Actions"],
        matching(state.products, (p) => [p.sku, p.name, p.size, p.color]).map(
          (p) => [
            cell(p.sku, p.name),
            [p.size, p.color].filter(Boolean).join(" / ") || "—",
            money(p.priceCents),
            state.stock.find((s) => s.productId === p.id)?.quantity ?? 0,
            owner()
              ? actions(btn("Edit", () => productEditor(p), "small"))
              : "—",
          ],
        ),
      ),
  );
}
function costing() {
  return costingView({
    state,
    canEdit: owner(),
    n,
    btn,
    actions,
    cell,
    table,
    panel,
    detail,
    kpi,
    grid,
    field,
    val,
    openEditor,
    viewDetail,
    perform,
    money,
  });
}
function purchasing() {
  return purchasingView({
    state,
    canBuy: inventoryAccess(),
    canPay: financeAccess(),
    n,
    btn,
    actions,
    cell,
    table,
    panel,
    detail,
    kpi,
    grid,
    field,
    val,
    values,
    openEditor,
    viewDetail,
    perform,
    confirmAction,
    matching,
    listPanel,
    pill,
    money,
  });
}
function supplierEditor() {
  openEditor(
    "New supplier",
    (r) => {
      const g = grid();
      g.append(
        field("Name", "name"),
        field("Supplier type", "type", {
          options: [
            ["material", "Material / stock supplier"],
            ["finished", "Finished goods supplier"],
            ["manufacturer", "Manufacturer"],
            ["both", "Both / all categories"],
          ],
        }),
        field("Email", "email", { type: "email", required: false, max: 254 }),
        field("Phone", "phone", { type: "tel", required: false, max: 40 }),
        field("Notes", "notes", {
          type: "textarea",
          required: false,
          max: 1000,
          full: true,
        }),
      );
      r.append(g);
    },
    (r) =>
      perform(
        "supplier-create",
        values(r, ["name", "type", "email", "phone", "notes"]),
      ),
  );
}
function suppliers() {
  return listPanel(
    "Supplier records",
    [btn("New supplier", supplierEditor, "primary")],
    () =>
      table(
        ["Name", "Type", "Contact", "Notes"],
        matching(state.suppliers, (s) => [
          s.name,
          s.type,
          s.email,
          s.phone,
        ]).map((s) => [
          s.name,
          pill(s.type),
          cell(s.email || "—", s.phone || ""),
          s.notes || "—",
        ]),
      ),
  );
}
function quoteEditor(o = null, inq = null, customerId = "") {
  if (!state.customers.length || !state.products.length) {
    msg(
      "Create at least one customer and product SKU before preparing a quotation.",
      true,
    );
    return;
  }
  openEditor(
    o ? "Edit " + o.number : "New quotation",
    (r) => {
      const g = grid();
      g.append(
        field("Customer", "customerId", {
          options: state.customers.map((c) => [
            c.id,
            c.name + " " + (c.company || ""),
          ]),
          value: o?.customerId || customerId,
        }),
        field("Sales type", "salesType", {
          options: opts(["retail", "wholesale", "bulk"]),
          value: o?.salesType || "retail",
        }),
        field("Source", "source", {
          options: opts(["website", "walk-in", "phone", "social", "other"]),
          value: o?.source || (inq ? "website" : "walk-in"),
        }),
        field("Due date", "dueDate", {
          type: "date",
          value: o?.dueDate || upcoming(),
        }),
        field("Notes", "notes", {
          type: "textarea",
          required: false,
          max: 1000,
          full: true,
          value: o?.notes || (inq?.message || "").slice(0, 1000),
        }),
      );
      r.append(g);
      if (inq)
        r.append(
          n(
            "p",
            "notice",
            "Linked website inquiry: " +
              inq.name +
              ". Verify SKU, quantities and selling prices before saving.",
          ),
        );
      r.append(n("div", "section-label", "Order items"));
      const lines = n("div");
      lines.className = "quote-lines";
      r.append(lines);
      const add = (item = {}) => {
        const line = n("div", "line-row");
        line.append(
          field("SKU", "productId", {
            options: productOptions(),
            value: item.productId || "",
          }),
          field("Quantity", "quantity", {
            type: "number",
            min: 1,
            step: 1,
            value: item.quantity || 1,
          }),
          field("Unit price (NPR)", "unitPrice", {
            type: "number",
            min: 0,
            step: ".01",
            value: item.priceCents === undefined ? "" : price(item.priceCents),
          }),
          btn(
            "Remove",
            () => {
              if (lines.children.length > 1) line.remove();
              else
                $("dialogError").textContent = "At least one item is required.";
            },
            "small danger",
          ),
        );
        line
          .querySelector("[name=productId]")
          .addEventListener("change", (e) => {
            const p = get(state.products, e.target.value);
            if (p)
              line.querySelector("[name=unitPrice]").value = price(
                p.priceCents,
              );
          });
        lines.append(line);
      };
      if (o) o.lines.forEach(add);
      else if (inq?.items?.length) {
        inq.items.forEach((i) => {
          const product = state.products.find(
            (p) =>
              p.catalogueId === i.productId && (!i.size || p.size === i.size),
          );
          add({
            productId: product?.id,
            quantity: i.quantity,
            priceCents: product?.priceCents,
          });
        });
      } else add();
      r.append(btn("Add item", () => add(), "small"));
    },
    (r) =>
      perform(
        o ? "quote-update" : "quote-create",
        {
          ...values(r, [
            "customerId",
            "salesType",
            "source",
            "dueDate",
            "notes",
          ]),
          lines: [...r.querySelectorAll(".line-row")].map((row) =>
            values(row, ["productId", "quantity", "unitPrice"]),
          ),
          ...(o ? { id: o.id } : inq ? { inquiryId: inq.id } : {}),
        },
        () => {
          if (inq) {
            inquiry = null;
            $("inquiryBanner").hidden = true;
            history.replaceState(null, "", "/operations");
          }
        },
      ),
  );
}
function documentLink(orderId = "", label = "Open document workspace") {
  const link = n("a", "document-link", label);
  link.href =
    "/documents.html" +
    (orderId ? "?order=" + encodeURIComponent(orderId) : "");
  return link;
}
function documents() {
  return panel(
    "Document generation",
    n(
      "p",
      "subtle",
      "Use the saved sales and payment records to create print-ready documents. Manage company details from the document workspace.",
    ),
    documentLink(),
  );
}
function orderDetails(o) {
  viewDetail(o.number, (r) => {
    r.append(
      documentLink(o.id, "Business documents"),
      detail([
        ["Customer", customerName(o.customerId)],
        ["Status", stateLabel(o.status)],
        ["Sales type", stateLabel(o.salesType)],
        ["Source", stateLabel(o.source)],
        ["Due", o.dueDate],
        ["Quotation/order value", money(o.totalCents)],
        ["Payments received", money(o.paidCents)],
        ["Unpaid quoted/order amount", money(o.outstandingCents)],
        ...(owner()
          ? [
              ["Recorded direct order expenses", money(o.directExpensesCents)],
              ["Allocated recorded job costs", money(o.allocatedJobCostCents)],
              [
                "Indicative contribution (not profit)",
                o.indicativeContributionCents === null
                  ? "—"
                  : money(o.indicativeContributionCents),
              ],
            ]
          : []),
        ["Notes", o.notes || "—"],
      ]),
      panel(
        "Order lines",
        table(
          ["SKU", "Ordered", "Unit price", "Delivered"],
          o.lines.map((l) => [
            l.sku + " / " + l.name,
            l.quantity,
            money(l.priceCents),
            l.delivered,
          ]),
        ),
      ),
      panel(
        "Linked production",
        table(
          ["Job", "Stage", "Qty allocated"],
          state.jobs
            .filter((j) => j.allocations.some((a) => a.orderId === o.id))
            .map((j) => [
              j.number,
              pill(j.stage),
              j.allocations
                .filter((a) => a.orderId === o.id)
                .reduce((a, x) => a + x.quantity, 0),
            ]),
        ),
      ),
      panel(
        "Payment history",
        table(
          ["Date", "Reference", "Amount"],
          state.payments
            .filter((p) => p.orderId === o.id)
            .map((p) => [p.date, p.reference, money(p.amountCents)]),
        ),
      ),
    );
  });
}
function deliveryEditor(o) {
  openEditor(
    "Deliver " + o.number,
    (r) => {
      r.append(
        field("Unique delivery reference", "reference", { max: 80 }),
        n(
          "p",
          "subtle",
          "Enter quantities to dispatch from finished stock. Unfinished linked jobs must be completed or cancelled before their allocated units can be delivered.",
        ),
      );
      for (const l of o.lines.filter((l) => l.quantity > l.delivered)) {
        const row = n("div", "delivery-row");
        row.dataset.lineId = l.id;
        row.append(
          cell(l.sku + " / " + l.name, l.quantity - l.delivered + " remaining"),
          field("Deliver qty", "quantity", {
            type: "number",
            min: 0,
            step: 1,
            value: "0",
          }),
        );
        r.append(row);
      }
    },
    (r) =>
      perform("order-deliver", {
        id: o.id,
        reference: val(r, "reference"),
        lines: [...r.querySelectorAll(".delivery-row")]
          .map((row) => ({
            lineId: row.dataset.lineId,
            quantity: val(row, "quantity"),
          }))
          .filter((x) => Number(x.quantity) > 0),
      }),
    null,
    "Record delivery",
  );
}
function orders() {
  return listPanel(
    "Sales records",
    [btn("New quotation", () => quoteEditor(), "primary")],
    () =>
      table(
        [
          "Order / customer",
          "Type / due",
          "Status",
          "Total / balance",
          "Actions",
        ],
        matching(state.orders, (o) => [
          o.number,
          customerName(o.customerId),
          o.salesType,
          o.status,
          o.source,
        ])
          .slice()
          .reverse()
          .map((o) => [
            cell(o.number, customerName(o.customerId)),
            cell(stateLabel(o.salesType), o.dueDate),
            pill(o.status),
            cell(
              money(o.totalCents),
              o.status === "quote"
                ? "Quotation only"
                : o.status === "cancelled"
                  ? "Cancelled"
                  : money(o.outstandingCents) + " due",
            ),
            actions(
              btn("Details", () => orderDetails(o), "small"),
              o.status === "quote" &&
                btn("Edit", () => quoteEditor(o), "small"),
              o.status === "quote" &&
                btn(
                  "Confirm",
                  () =>
                    confirmAction("Confirm " + o.number, "order-confirm", {
                      id: o.id,
                    }),
                  "small primary",
                ),
              o.status === "confirmed" &&
                btn("Deliver", () => deliveryEditor(o), "small"),
              financeAccess() &&
                ["confirmed", "delivered"].includes(o.status) &&
                o.outstandingCents > 0 &&
                btn("Payment", () => paymentEditor(o), "small"),
              ["quote", "confirmed"].includes(o.status) &&
                btn(
                  "Cancel",
                  () =>
                    confirmAction("Cancel " + o.number, "order-cancel", {
                      id: o.id,
                    }),
                  "small danger",
                ),
            ),
          ]),
      ),
  );
}
function jobEditor() {
  if (!state.products.length) {
    msg("Create a product SKU first.", true);
    return;
  }
  openEditor(
    "New production job",
    (r) => {
      const g = grid();
      g.append(
        field("SKU", "productId", { options: productOptions() }),
        field("Production quantity", "quantity", {
          type: "number",
          min: 1,
          step: 1,
          value: "1",
        }),
        field("Manufacturing", "manufacturing", {
          options: opts(["in-house", "outsourced"]),
          value: "in-house",
        }),
        field("Outsourced manufacturer", "supplierId", {
          options: state.suppliers
            .filter((s) => ["manufacturer", "both"].includes(s.type))
            .map((s) => [s.id, s.name]),
          required: false,
        }),
        field("Due date", "dueDate", { type: "date", value: upcoming() }),
        field("Assigned team / worker", "assignee", {
          required: false,
          max: 100,
        }),
        field("Notes", "notes", {
          type: "textarea",
          required: false,
          max: 1000,
          full: true,
        }),
      );
      r.append(
        g,
        n(
          "div",
          "section-label",
          "Allocate quantities to confirmed orders (optional)",
        ),
      );
      const allocations = n("div");
      r.append(allocations);
      const supplier = g.querySelector("[name=supplierId]"),
        manufacturing = g.querySelector("[name=manufacturing]");
      function mode() {
        supplier.disabled = manufacturing.value !== "outsourced";
        supplier.required = !supplier.disabled;
        if (supplier.disabled) supplier.value = "";
      }
      function allocate() {
        allocations.replaceChildren();
        const sku = val(g, "productId");
        for (const o of state.orders.filter((o) => o.status === "confirmed"))
          for (const l of o.lines.filter((l) => l.productId === sku)) {
            const open = state.jobs
              .filter((j) => !["completed", "cancelled"].includes(j.stage))
              .flatMap((j) => j.allocations)
              .filter((a) => a.orderId === o.id && a.lineId === l.id)
              .reduce((a, x) => a + x.quantity, 0);
            const available = l.quantity - l.delivered - open;
            if (available <= 0) continue;
            const row = n("div", "allocation-row");
            row.dataset.orderId = o.id;
            row.dataset.lineId = l.id;
            row.append(
              cell(
                o.number + " · " + customerName(o.customerId),
                available + " unallocated",
              ),
              field("Allocate qty", "quantity", {
                type: "number",
                min: 0,
                step: 1,
                value: "0",
              }),
            );
            allocations.append(row);
          }
        if (!allocations.children.length)
          allocations.append(
            n(
              "p",
              "subtle",
              "No unallocated confirmed order units for this SKU. You can make stock without an order.",
            ),
          );
      }
      manufacturing.addEventListener("change", mode);
      g.querySelector("[name=productId]").addEventListener("change", allocate);
      mode();
      allocate();
    },
    (r) =>
      perform("job-create", {
        ...values(r, [
          "productId",
          "quantity",
          "manufacturing",
          "supplierId",
          "dueDate",
          "assignee",
          "notes",
        ]),
        allocations: [...r.querySelectorAll(".allocation-row")]
          .map((row) => ({
            orderId: row.dataset.orderId,
            lineId: row.dataset.lineId,
            quantity: val(row, "quantity"),
          }))
          .filter((x) => Number(x.quantity) > 0),
      }),
  );
}
const chains = {
  "in-house": ["planned", "cutting", "stitching", "finishing", "qc"],
  outsourced: ["planned", "outsourced", "qc"],
};
function nextStage(j) {
  return chains[j.manufacturing]?.[
    chains[j.manufacturing].indexOf(j.stage) + 1
  ];
}
function jobDetails(j) {
  viewDetail(j.number, (r) =>
    r.append(
      detail([
        ["SKU", productName(j.productId)],
        ["Quantity", j.quantity],
        ["Manufacturing", stateLabel(j.manufacturing)],
        ["Manufacturer", supplierName(j.supplierId)],
        ["Stage", stateLabel(j.stage)],
        ["Due date", j.dueDate],
        ["Assigned", j.assignee || "—"],
        ["Received into stock", j.receivedQuantity],
        [
          "QC",
          j.qc
            ? j.qc.accepted +
              " accepted / " +
              j.qc.rejected +
              " rejected / " +
              j.qc.rework +
              " rework"
            : "Not recorded",
        ],
        ["Notes", j.notes || "—"],
        ...(owner()
          ? [["Recorded job expenses", money(j.recordedCostCents)]]
          : []),
      ]),
      panel(
        "Stage history",
        table(
          ["Stage", "Date"],
          j.history.map((h) => [
            pill(h.stage),
            new Date(h.at).toLocaleString(),
          ]),
        ),
      ),
      panel(
        "Order allocations",
        table(
          ["Order", "Allocated qty"],
          j.allocations.map((a) => [a.orderNumber, a.quantity]),
        ),
      ),
    ),
  );
}
function qcEditor(j) {
  openEditor(
    "Quality control · " + j.number,
    (r) => {
      r.append(
        n(
          "p",
          "subtle",
          "Accepted + rejected + rework must equal " +
            j.quantity +
            " units. Rework must be zero before completing.",
        ),
      );
      const g = grid();
      g.append(
        field("Accepted", "accepted", {
          type: "number",
          min: 0,
          step: 1,
          value: j.qc?.accepted ?? j.quantity,
        }),
        field("Rejected", "rejected", {
          type: "number",
          min: 0,
          step: 1,
          value: j.qc?.rejected ?? 0,
        }),
        field("Rework", "rework", {
          type: "number",
          min: 0,
          step: 1,
          value: j.qc?.rework ?? 0,
        }),
        field("Notes", "notes", {
          type: "textarea",
          required: false,
          max: 1000,
          value: j.qc?.notes || "",
          full: true,
        }),
      );
      r.append(g);
    },
    (r) =>
      perform("job-qc", {
        id: j.id,
        ...values(r, ["accepted", "rejected", "rework", "notes"]),
      }),
  );
}
function issueEditor(j) {
  openEditor(
    "Issue raw materials · " + j.number,
    (r) => {
      const g = grid();
      g.append(
        field("Raw material", "stockId", {
          options: state.stock
            .filter((s) => s.kind === "raw")
            .map((s) => [
              s.id,
              s.name + " (" + s.quantity + " " + s.unit + ")",
            ]),
        }),
        field("Quantity (stock unit)", "quantity", {
          type: "number",
          min: ".001",
          step: ".001",
        }),
        field("Unique issue reference", "reference", { max: 80, full: true }),
      );
      r.append(g);
    },
    (r) =>
      perform("material-issue", {
        jobId: j.id,
        ...values(r, ["stockId", "quantity", "reference"]),
      }),
  );
}
function production() {
  return listPanel(
    "Production jobs",
    owner() ? [btn("New job", jobEditor, "primary")] : [],
    () =>
      table(
        ["Job / product", "Method / assignee", "Qty / due", "Stage", "Actions"],
        matching(state.jobs, (j) => [
          j.number,
          productName(j.productId),
          j.manufacturing,
          j.stage,
          j.assignee,
        ])
          .slice()
          .reverse()
          .map((j) => {
            const next = nextStage(j),
              open = !["completed", "cancelled"].includes(j.stage);
            return [
              cell(j.number, productName(j.productId)),
              cell(
                stateLabel(j.manufacturing),
                j.manufacturing === "outsourced"
                  ? supplierName(j.supplierId)
                  : j.assignee || "—",
              ),
              cell(j.quantity + " units", j.dueDate),
              pill(j.stage),
              actions(
                btn("Details", () => jobDetails(j), "small"),
                open &&
                  next &&
                  btn(
                    "Start " + stateLabel(next),
                    () =>
                      confirmAction(
                        "Move to " + stateLabel(next),
                        "job-stage",
                        { id: j.id, stage: next },
                      ),
                    "small primary",
                  ),
                open &&
                  j.stage !== "qc" &&
                  btn("Issue material", () => issueEditor(j), "small"),
                j.stage === "qc" &&
                  btn("Record QC", () => qcEditor(j), "small"),
                j.stage === "qc" &&
                  j.qc?.rework === 0 &&
                  btn(
                    "Complete & receive",
                    () =>
                      confirmAction(
                        "Complete and receive accepted units",
                        "job-stage",
                        { id: j.id, stage: "completed" },
                      ),
                    "small primary",
                  ),
                j.stage === "planned" &&
                  owner() &&
                  btn(
                    "Cancel",
                    () =>
                      confirmAction("Cancel " + j.number, "job-stage", {
                        id: j.id,
                        stage: "cancelled",
                      }),
                    "small danger",
                  ),
              ),
            ];
          }),
      ),
  );
}
function materialEditor() {
  openEditor(
    "New raw material",
    (r) => {
      const g = grid();
      g.append(
        field("Material code", "code", { max: 80 }),
        field("Material name", "name"),
        field("Stock unit", "unit", { value: "m", max: 20 }),
        field("Low stock threshold", "reorderLevel", {
          type: "number",
          min: 0,
          step: ".001",
          value: "0",
        }),
      );
      r.append(g);
    },
    (r) =>
      perform(
        "material-create",
        values(r, ["code", "name", "unit", "reorderLevel"]),
      ),
  );
}
function stockEditor(item) {
  openEditor(
    "Adjust stock · " + item.name,
    (r) => {
      const g = grid();
      g.append(
        field("Direction", "direction", {
          options: [
            ["in", "Stock in"],
            ["out", "Stock out"],
          ],
          value: "in",
        }),
        field("Quantity (" + item.unit + ")", "quantity", {
          type: "number",
          min: item.kind === "raw" ? ".001" : 1,
          step: item.kind === "raw" ? ".001" : 1,
        }),
        field("Unique reference", "reference", { max: 80 }),
        field("Supplier (stock in, optional)", "supplierId", {
          options: state.suppliers.map((s) => [s.id, s.name]),
          required: false,
        }),
        field("Reason", "notes", { max: 200, full: true }),
        field("Incoming unit cost (NPR, optional)", "unitCost", {
          type: "number",
          min: 0,
          step: 0.01,
          required: false,
        }),
      );
      r.append(
        g,
        n(
          "p",
          "subtle",
          "For stock-in adjustments, leave cost blank only if unknown. Use Purchasing for supplier purchases. Stock-out uses the current weighted average.",
        ),
      );
    },
    (r) =>
      perform("stock-adjust", {
        stockId: item.id,
        ...values(r, [
          "direction",
          "quantity",
          "reference",
          "supplierId",
          "notes",
          "unitCost",
        ]),
      }),
  );
}
function inventory() {
  const d = n("div");
  d.append(
    listPanel(
      "Stock balances",
      inventoryAccess() ? [btn("New material", materialEditor, "primary")] : [],
      () =>
        table(
          ["Code / material", "Type", "Available", "Status", "Actions"],
          matching(state.stock, (s) => [s.code, s.name, s.kind]).map((s) => [
            cell(s.code, s.name),
            stateLabel(s.kind),
            s.quantity + " " + s.unit,
            s.quantity <= s.reorderLevel
              ? n("span", "pill warn", "Low stock")
              : n("span", "pill", "Available"),
            inventoryAccess()
              ? actions(btn("Adjust", () => stockEditor(s), "small"))
              : "—",
          ]),
        ),
    ),
  );
  if (inventoryAccess())
    d.append(
      panel(
        "Recent movements",
        table(
          ["Date", "Item", "Movement", "Balance", "Reference / reason"],
          state.movements
            .slice(-100)
            .reverse()
            .map((m) => [
              new Date(m.createdAt).toLocaleDateString(),
              get(state.stock, m.stockId)?.name || m.stockId,
              (m.delta > 0 ? "+" : "") + m.delta,
              m.balance,
              cell(
                m.reference,
                m.reason +
                  (m.supplierId ? " · " + supplierName(m.supplierId) : "") +
                  (m.notes ? " · " + m.notes : ""),
              ),
            ]),
        ),
      ),
    );
  return d;
}
function paymentEditor(o = null) {
  openEditor(
    "Record payment",
    (r) => {
      const g = grid();
      g.append(
        field("Order", "orderId", {
          options: orderOptions(),
          value: o?.id || "",
          full: true,
        }),
        field("Amount (NPR)", "amount", {
          type: "number",
          min: ".01",
          step: ".01",
        }),
        field("Method", "method", {
          options: opts(["cash", "bank", "wallet", "other"]),
          value: "cash",
        }),
        field("Unique payment reference", "reference", { max: 80 }),
        field("Date", "date", { type: "date", value: today() }),
        field("Notes", "notes", {
          type: "textarea",
          required: false,
          max: 1000,
          full: true,
        }),
      );
      r.append(g);
    },
    (r) =>
      perform(
        "payment-create",
        values(r, [
          "orderId",
          "amount",
          "method",
          "reference",
          "date",
          "notes",
        ]),
      ),
  );
}
function expenseEditor() {
  openEditor(
    "Record expense",
    (r) => {
      const g = grid();
      g.append(
        field("Amount (NPR)", "amount", {
          type: "number",
          min: ".01",
          step: ".01",
        }),
        field("Category", "category", {
          options: opts([
            "material",
            "labour",
            "outsourcing",
            "transport",
            "overhead",
            "other",
          ]),
        }),
        field("Unique reference", "reference", { max: 80 }),
        field("Date", "date", { type: "date", value: today() }),
        field("Linked order (optional)", "orderId", {
          options: orderOptions(),
          required: false,
        }),
        field("Linked production job (optional)", "jobId", {
          options: jobOptions(),
          required: false,
        }),
        field("Notes", "notes", {
          type: "textarea",
          required: false,
          max: 1000,
          full: true,
        }),
      );
      r.append(
        g,
        n(
          "p",
          "subtle",
          "Choose an order OR a job, or leave both blank for an overhead expense.",
        ),
      );
    },
    (r) =>
      perform(
        "expense-create",
        values(r, [
          "amount",
          "category",
          "reference",
          "date",
          "orderId",
          "jobId",
          "notes",
        ]),
      ),
  );
}
function finance() {
  const d = n("div"),
    s = state.summary,
    k = n("div", "kpis");
  const report = n("a", "document-link", "Open advanced financial reports");
  report.href = "/finance.html";
  d.append(report);
  k.append(
    kpi("Booked value", money(s.bookedValueCents)),
    kpi("Cash received", money(s.cashReceivedCents)),
    kpi("Outstanding", money(s.outstandingCents)),
    kpi("Manual expenses", money(s.recordedExpensesCents)),
    kpi("Supplier payments", money(s.purchasing?.supplierPaidCents)),
    kpi(
      "Supplier commitments due",
      money(s.purchasing?.supplierOutstandingCents),
    ),
  );
  d.append(
    k,
    panel(
      "Payments",
      toolbar(
        "Payment records",
        [btn("Record payment", () => paymentEditor(), "primary")],
        false,
      ),
      table(
        ["Date", "Reference", "Order", "Method", "Amount"],
        state.payments
          .slice()
          .reverse()
          .map((p) => [
            p.date,
            p.reference,
            get(state.orders, p.orderId)?.number,
            stateLabel(p.method),
            money(p.amountCents),
          ]),
      ),
    ),
    panel(
      "Expenses",
      toolbar(
        "Expense records",
        [btn("Record expense", expenseEditor, "primary")],
        false,
      ),
      table(
        ["Date", "Reference", "Category", "Linked record", "Amount"],
        state.expenses
          .slice()
          .reverse()
          .map((p) => [
            p.date,
            p.reference,
            stateLabel(p.category),
            get(state.orders, p.orderId)?.number ||
              get(state.jobs, p.jobId)?.number ||
              "Overhead",
            money(p.amountCents),
          ]),
      ),
    ),
    n(
      "p",
      "subtle",
      "Record supplier payments in Purchasing, not again as manual expenses. This is a cash and direct-cost tracker, not an accounting system. No tax, payroll or refunds. See Costing for weighted-average inventory and job cost review.",
    ),
  );
  return d;
}
function reports() {
  const d = n("div");
  d.append(
    panel(
      "Order balances",
      table(
        [
          "Order / customer",
          "Order value",
          "Cash received",
          "Balance",
          "Direct + allocated job costs",
          "Indicative contribution",
        ],
        state.orders
          .filter((o) => ["confirmed", "delivered"].includes(o.status))
          .map((o) => [
            cell(o.number, customerName(o.customerId)),
            money(o.totalCents),
            money(o.paidCents),
            money(o.outstandingCents),
            money(o.directExpensesCents + o.allocatedJobCostCents),
            money(o.indicativeContributionCents),
          ]),
      ),
    ),
    panel(
      "Job costs and quality",
      table(
        ["Job", "Planned", "Accepted", "Rejected", "Stage", "Recorded costs"],
        state.jobs.map((j) => [
          j.number,
          j.quantity,
          j.qc?.accepted ?? "—",
          j.qc?.rejected ?? "—",
          pill(j.stage),
          money(j.recordedCostCents),
        ]),
      ),
    ),
    panel(
      "Recent activity",
      table(
        ["Timestamp", "Staff / role", "Action"],
        state.audit
          .slice(-100)
          .reverse()
          .map((a) => [
            new Date(a.createdAt).toLocaleString(),
            cell(
              a.actorName || roleLabel(a.actor),
              a.actorId || roleLabel(a.actor),
            ),
            stateLabel(a.action),
          ]),
      ),
    ),
    n(
      "p",
      "subtle",
      "Indicative contribution = order value minus recorded direct expenses and job costs (manual expenses plus accepted outsourced services) allocated by planned quantity. This older indicative order-commitment figure is not delivery-based gross profit. See advanced financial reports for valued deliveries.",
    ),
  );
  return d;
}
async function checkInquiry() {
  const id = new URLSearchParams(location.search).get("inquiry");
  if (!id || !salesAccess()) return;
  try {
    inquiry = await api(
      "/api/admin/operations/inquiry/" + encodeURIComponent(id),
    );
    const banner = $("inquiryBanner");
    banner.hidden = false;
    banner.replaceChildren(
      n("strong", "", "Clothing inquiry: " + inquiry.name),
      n("span", "subtle", " · " + inquiry.items.length + " item selections"),
      btn(
        "Create customer & quotation",
        () => customerEditor(null, inquiry),
        "small primary",
      ),
      btn(
        "Use existing customer",
        () => {
          navigate("Orders");
          quoteEditor(null, inquiry);
        },
        "small",
      ),
    );
    navigate("Orders");
  } catch (e) {
    msg(e.message, true);
  }
}
function staffAdministration() {
  return staffView({
    n,
    btn,
    actions,
    cell,
    table,
    panel,
    detail,
    kpi,
    grid,
    field,
    val,
    openEditor,
    viewDetail,
    staffData,
    staffAction,
  });
}
async function staffAction(path, method, payload) {
  await api("/api/admin/staff" + path, {
    method,
    headers: { "x-csrf-token": token },
    body: JSON.stringify(payload),
  });
  $("editor").close();
  msg("Staff account saved.");
  await load();
}
function signedOut(message = "Sign in to continue.") {
  token = null;
  role = null;
  state = null;
  inquiry = null;
  sessionInfo = null;
  staffData = null;
  current = "Dashboard";
  $("application").hidden = true;
  $("passwordGate").hidden = true;
  $("passwordForm").reset();
  $("loginGate").hidden = false;
  $("loginMessage").textContent = message;
  $("content").replaceChildren();
  $("inquiryBanner").hidden = true;
  if ($("editor").open) $("editor").close();
}
function passwordGate(required = false) {
  $("application").hidden = true;
  $("loginGate").hidden = true;
  $("passwordGate").hidden = false;
  $("passwordHint").textContent = required
    ? "You must replace the temporary password before accessing business data."
    : "Change your password. Other sessions will be signed out.";
  $("passwordCancel").hidden = required;
  $("passwordMessage").textContent = "";
  $("passwordForm").reset();
}
async function signedIn(data) {
  sessionInfo = data;
  token = data.csrf;
  role = data.role;
  $("loginGate").hidden = true;
  if (data.mustChangePassword) {
    passwordGate(true);
    return;
  }
  $("passwordGate").hidden = true;
  $("application").hidden = false;
  $("changePassword").hidden = !data.username;
  await load();
  await checkInquiry();
}
$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = e.target.querySelector("button");
  button.disabled = true;
  try {
    const username = e.target.elements.username.value.trim(),
      key = e.target.elements.key.value;
    const data = await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify(username ? { username, password: key } : { key }),
    });
    e.target.reset();
    await signedIn(data);
  } catch (e) {
    $("loginMessage").textContent = e.message;
    $("loginMessage").className = "error";
    $("loginGate").hidden = false;
    $("application").hidden = true;
    e.target.elements.key.value = "";
  } finally {
    button.disabled = false;
  }
});
async function logout() {
  try {
    await api("/api/admin/logout", {
      method: "POST",
      headers: { "x-csrf-token": token },
      body: "{}",
    });
    signedOut("Signed out.");
  } catch (e) {
    if (e.status === 401) signedOut();
    else if (!$("passwordGate").hidden)
      $("passwordMessage").textContent = e.message;
    else msg(e.message, true);
  }
}
$("logout").addEventListener("click", logout);
$("passwordLogout").addEventListener("click", logout);
$("changePassword").addEventListener("click", () => passwordGate(false));
$("passwordCancel").addEventListener("click", () =>
  signedIn(sessionInfo).catch((e) => signedOut(e.message)),
);
$("passwordForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target,
    button = f.querySelector("button[type=submit]");
  if (button.disabled) return;
  if (f.elements.newPassword.value !== f.elements.confirmPassword.value) {
    $("passwordMessage").textContent = "Passwords do not match.";
    return;
  }
  button.disabled = true;
  try {
    const data = await api("/api/admin/password", {
      method: "POST",
      headers: { "x-csrf-token": token },
      body: JSON.stringify({
        currentPassword: f.elements.currentPassword.value,
        newPassword: f.elements.newPassword.value,
      }),
    });
    f.reset();
    await signedIn(data);
    msg("Password changed.");
  } catch (e) {
    if (e.status === 401) signedOut(e.message);
    else $("passwordMessage").textContent = e.message;
  } finally {
    button.disabled = false;
  }
});
$("refresh").addEventListener("click", () => load(true).catch(() => {}));
for (const name of ["closeDialog", "cancelDialog"])
  $(name).addEventListener("click", () => {
    if (!busy) $("editor").close();
  });
$("editor").addEventListener("cancel", (e) => {
  if (busy) e.preventDefault();
});
$("editor").addEventListener("close", () => {
  $("fields")
    .querySelectorAll("input[type=password]")
    .forEach((input) => {
      input.value = "";
    });
});
$("editorForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy || !submitAction) return;
  busy = true;
  $("saveButton").disabled = true;
  $("dialogError").textContent = "";
  try {
    await submitAction();
  } catch (e) {
    if (e.status === 401) signedOut("Session expired. Sign in again.");
    else $("dialogError").textContent = e.message;
  } finally {
    busy = false;
    $("saveButton").disabled = false;
  }
});
try {
  const d = await api("/api/admin/session");
  if (d.authenticated) await signedIn(d);
  else signedOut();
} catch (e) {
  signedOut(e.message);
}
