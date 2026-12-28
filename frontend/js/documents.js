import { api, element } from "./api.js";
const $ = (id) => document.getElementById(id);
const el = (tag, cls, txt) => element(tag, cls, txt);
const base = "/api/admin/operations/documents";
const params = new URLSearchParams(location.search);
const currency = (c) =>
  new Intl.NumberFormat("en-NP", {
    style: "currency",
    currency: "NPR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(c / 100);
const label = (s) =>
  ({
    quote: "Quotation",
    confirmed: "Confirmed",
    delivered: "Delivered",
    cancelled: "Cancelled",
    bulk: "Bulk made-to-order",
  })[s] ||
  String(s ?? "")
    .replaceAll("-", " ")
    .replace(/^./, (x) => x.toUpperCase());
const date = (v) => {
  if (!v) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? "—"
    : new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Kathmandu",
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(d);
};
const stateMessage = (message = "", error = false) => {
  $("status").textContent = message;
  $("status").className = error ? "error" : "";
};
const paragraph = (container, value, cls = "") => {
  if (value) container.append(el("p", cls, value));
};
function setProfile(profile) {
  for (const key of ["name", "address", "email", "phone", "logoMode"])
    $("profile").elements[key].value = profile[key] ?? "";
}
const optionRequests = { order: 0, purchase: 0 };
let csrf;
async function loadOptions(orderId, kind = "order") {
  const ticket = ++optionRequests[kind],
    target = $(kind === "purchase" ? "purchaseOptions" : "options");
  target.replaceChildren();
  if (!orderId) {
    target.append(
      el("p", "muted", "Select a record to see available documents."),
    );
    return;
  }
  target.append(el("p", "muted", "Loading documents…"));
  try {
    const { options } = await api(
      base +
        (kind === "purchase" ? "/purchases" : "") +
        "/" +
        encodeURIComponent(orderId),
      { cache: "no-store" },
    );
    if (ticket !== optionRequests[kind]) return;
    target.replaceChildren();
    if (!options.length) {
      target.append(
        el("p", "muted", "No printable documents for this cancelled record."),
      );
      return;
    }
    for (const option of options) {
      const row = el("div", "option"),
        title = el("div");
      title.append(
        el("strong", "", option.label),
        el("p", "muted", date(option.date)),
      );
      const link = el("a", "action", "Preview");
      link.href =
        "/documents.html?" +
        new URLSearchParams({
          [kind]: orderId,
          type: option.type,
          ...(option.ref ? { ref: option.ref } : {}),
        });
      row.append(title, link);
      target.append(row);
    }
  } catch (e) {
    if (ticket === optionRequests[kind])
      target.replaceChildren(el("p", "error", e.message));
  }
}
async function centre() {
  const data = await api(base, { cache: "no-store" });
  setProfile(data.profile);
  $("salesDocuments").hidden = !data.canSales;
  $("purchaseDocuments").hidden = !data.canPurchase;
  $("profilePanel").hidden = !data.canEditProfile;
  const select = $("order");
  for (const order of data.orders) {
    const option = el(
      "option",
      "",
      order.number + " · " + order.customer + " · " + label(order.status),
    );
    option.value = order.id;
    select.append(option);
  }
  const initial = params.get("order");
  if (data.orders.some((o) => o.id === initial)) select.value = initial;
  select.addEventListener("change", () => loadOptions(select.value));
  const purchase = $("purchase");
  for (const record of data.purchases || []) {
    const option = el(
      "option",
      "",
      record.number + " · " + record.supplier + " · " + label(record.status),
    );
    option.value = record.id;
    purchase.append(option);
  }
  const initialPurchase = params.get("purchase");
  if ((data.purchases || []).some((p) => p.id === initialPurchase))
    purchase.value = initialPurchase;
  purchase.addEventListener("change", () =>
    loadOptions(purchase.value, "purchase"),
  );
  $("profile").addEventListener("submit", async (event) => {
    event.preventDefault();
    $("saveProfile").disabled = true;
    $("profileStatus").textContent = "";
    try {
      const body = Object.fromEntries(new FormData(event.target));
      const { profile } = await api(base + "/profile", {
        method: "PUT",
        headers: { "x-csrf-token": csrf },
        body: JSON.stringify(body),
      });
      setProfile(profile);
      $("profileStatus").textContent = "Company profile saved.";
      $("profileStatus").className = "";
    } catch (e) {
      $("profileStatus").textContent = e.message;
      $("profileStatus").className = "error";
    } finally {
      $("saveProfile").disabled = false;
    }
  });
  $("centre").hidden = false;
  stateMessage(
    data.demo
      ? "DEMO — use fictitious business and customer information only."
      : "",
  );
  await Promise.all([
    loadOptions(select.value),
    loadOptions(purchase.value, "purchase"),
  ]);
}
function tableFor(lines, priced) {
  const table = el("table", "doc-table"),
    head = el("thead"),
    tr = el("tr"),
    body = el("tbody");
  const headers = priced
    ? ["Product / SKU", "Qty", "Unit (NPR)", "Amount (NPR)"]
    : ["Product / SKU", "Dispatched quantity"];
  headers.forEach((h, i) => {
    const th = el("th", i ? "numeric" : "", h);
    th.scope = "col";
    tr.append(th);
  });
  head.append(tr);
  for (const line of lines) {
    const row = el("tr"),
      product = el("td");
    product.append(
      el("strong", "", line.name),
      el(
        "span",
        "sku",
        [line.sku, line.size, line.color].filter(Boolean).join(" / "),
      ),
    );
    row.append(
      product,
      el(
        "td",
        "numeric",
        String(line.quantity) + (line.unit ? " " + line.unit : ""),
      ),
    );
    if (priced)
      row.append(
        el("td", "numeric", (line.unitPriceCents / 100).toFixed(2)),
        el("td", "numeric", (line.lineTotalCents / 100).toFixed(2)),
      );
    body.append(row);
  }
  table.append(head, body);
  return table;
}
function totals(rows) {
  const wrap = el("div", "doc-totals");
  for (const [name, value, emphasis] of rows) {
    const r = el("div", "total-row" + (emphasis ? " emphasis" : ""));
    r.append(el("span", "", name), el("strong", "", value));
    wrap.append(r);
  }
  return wrap;
}
function renderPaper(doc) {
  const paper = $("paper");
  paper.replaceChildren();
  const head = el("header", "doc-head"),
    company = el("div", "doc-company"),
    title = el("div", "doc-title");
  if (doc.profile.logoMode === "local") {
    const logo = el("img", "company-logo");
    logo.src = "/images/company-logo.webp";
    logo.alt = doc.profile.name;
    logo.addEventListener("error", () => logo.remove());
    company.append(logo);
  }
  company.append(el("h2", "", doc.profile.name));
  paragraph(company, doc.profile.address);
  paragraph(
    company,
    [doc.profile.email, doc.profile.phone].filter(Boolean).join(" · "),
  );
  title.append(
    el("h1", "", doc.title),
    el("p", "", doc.reference),
    el("p", "", date(doc.date)),
  );
  head.append(company, title);
  paper.append(head);
  if (doc.demo)
    paper.append(el("div", "demo-mark", "DEMO — SAMPLE DOCUMENT ONLY"));
  if (doc.type === "invoice-draft")
    paper.append(el("div", "draft-mark", "DRAFT — NOT A TAX INVOICE"));
  const meta = el("div", "doc-meta"),
    customer = el("div"),
    order = el("div");
  customer.append(
    el("div", "label", doc.partyLabel || "Customer"),
    el("h3", "", doc.customer.name),
  );
  for (const v of [
    doc.customer.company,
    doc.customer.address,
    doc.customer.email,
    doc.customer.phone,
  ])
    paragraph(customer, v);
  order.append(
    el(
      "div",
      "label",
      doc.purchaseNumber ? "Purchase details" : "Order details",
    ),
  );
  for (const v of doc.purchaseNumber
    ? [
        "Purchase: " + doc.purchaseNumber,
        "Status: " + label(doc.status),
        "Category: " + label(doc.purchaseCategory),
        "Expected: " + date(doc.dueDate),
      ]
    : [
        "Order: " + doc.orderNumber,
        "Status: " + label(doc.status),
        "Sales type: " + label(doc.salesType),
        "Due: " + date(doc.dueDate),
      ])
    paragraph(order, v);
  meta.append(customer, order);
  paper.append(meta);
  if (doc.lines)
    paper.append(tableFor(doc.lines, doc.type !== "delivery-note"));
  if (doc.receipt) {
    paper.append(
      el(
        "h2",
        "",
        doc.type === "supplier-payment"
          ? "Recorded supplier payment"
          : "Recorded payment",
      ),
      totals([
        ["Payment method", label(doc.receipt.method)],
        [
          doc.type === "supplier-payment" ? "Amount paid" : "Amount received",
          currency(doc.receipt.amountCents),
          true,
        ],
      ]),
    );
  }
  if (doc.type === "delivery-note") {
    paper.append(
      totals([
        ["Total units on this dispatch", String(doc.deliveredUnits), true],
      ]),
    );
  } else if (doc.totals) {
    const rows = [
      [
        doc.type === "purchase-receipt"
          ? "This receipt value"
          : doc.purchaseNumber
            ? "Purchase total"
            : "Order / quote total",
        currency(doc.totals.totalCents),
        doc.type === "quotation" ||
          doc.type === "purchase-receipt" ||
          doc.type === "purchase-order",
      ],
    ];
    if (doc.totals.paidCents !== undefined)
      rows.push(
        ["Total payments recorded", currency(doc.totals.paidCents)],
        [
          doc.purchaseNumber
            ? "Current remaining commitment"
            : "Current outstanding",
          currency(doc.totals.outstandingCents),
          true,
        ],
      );
    paper.append(totals(rows));
  }
  const notes = el("div", "doc-notes");
  paragraph(notes, doc.notice);
  paragraph(notes, doc.copyNotice);
  if (
    ["delivery-note", "purchase-receipt", "supplier-payment"].includes(doc.type)
  ) {
    const signs = el("div", "signatures");
    signs.append(
      el(
        "div",
        "signature",
        doc.type === "delivery-note" ? "Dispatched by" : "Prepared by",
      ),
      el(
        "div",
        "signature",
        doc.type === "supplier-payment" ? "Approved by" : "Received by",
      ),
    );
    notes.append(signs);
  }
  paper.append(
    notes,
    el(
      "p",
      "doc-end",
      "Preview generated " + date(doc.generatedAt) + " · B I S Operations",
    ),
  );
  document.title = doc.title + " · " + doc.reference;
  $("paper").hidden = false;
  $("print").hidden = false;
  $("documentsHome").hidden = false;
  $("documentsHome").href =
    "/documents.html?" +
    new URLSearchParams({
      [doc.purchaseNumber ? "purchase" : "order"]:
        params.get(doc.purchaseNumber ? "purchase" : "order") || "",
    });
  stateMessage("");
}
async function preview() {
  const purchase = params.get("purchase"),
    order = purchase || params.get("order"),
    type = params.get("type"),
    ref = params.get("ref");
  if (!order || !type) throw new Error("Select an order and a document type.");
  const suffix = ref ? "?" + new URLSearchParams({ ref }) : "";
  const doc = await api(
    base +
      (purchase ? "/purchases" : "") +
      "/" +
      encodeURIComponent(order) +
      "/" +
      encodeURIComponent(type) +
      suffix,
    { cache: "no-store" },
  );
  renderPaper(doc);
}
$("print").addEventListener("click", () => window.print());
try {
  const session = await api("/api/admin/session", { cache: "no-store" });
  if (!session.authenticated)
    throw new Error("Sign in to Operations to continue.");
  if (
    session.mustChangePassword ||
    !["owner", "sales", "inventory", "finance"].includes(session.role)
  )
    throw new Error("Document permission required. Return to Operations.");
  csrf = session.csrf;
  if (params.has("type")) await preview();
  else await centre();
} catch (e) {
  stateMessage(e.message, true);
}
