import { canSalesDocuments, canPurchaseDocuments } from "./access.js";
import { randomUUID } from "node:crypto";
import { Router } from "express";
import {
  purchasesOf,
  purchaseProjection,
  purchaseReceiptsOf,
  supplierPaymentsOf,
} from "./purchasing.js";
import { asyncRoute, requireOrigin } from "../middleware/errorHandler.js";

const deny = (message, status = 400) => {
  const error = new Error(message);
  error.status = status;
  throw error;
};
const sum = (items, fn) => items.reduce((total, item) => total + fn(item), 0);
const defaultProfile = Object.freeze({
  name: "B I S Nepal",
  address: "",
  email: "",
  phone: "",
  logoMode: "wordmark",
});
const text = (value, label, max, required = false) => {
  if (
    typeof value !== "string" ||
    value.trim().length > max ||
    (required && !value.trim())
  )
    deny("Enter valid " + label + ".");
  return value.trim();
};
export function companyProfile(state) {
  const source = state.businessProfile || {};
  return {
    ...defaultProfile,
    ...Object.fromEntries(
      Object.keys(defaultProfile)
        .filter((k) => typeof source[k] === "string")
        .map((k) => [k, source[k]]),
    ),
  };
}
export function updateCompanyProfile(state, body) {
  if (!body || typeof body !== "object" || Array.isArray(body))
    deny("Invalid company profile.");
  const name = text(body.name, "business name", 120, true),
    address = text(body.address ?? "", "address", 250);
  const email = text(body.email ?? "", "email", 254),
    phone = text(body.phone ?? "", "phone", 40);
  const logoMode = body.logoMode ?? "wordmark";
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    deny("Invalid business email.");
  if (phone && !/^[\d+() .-]+$/.test(phone)) deny("Invalid business phone.");
  if (!["wordmark", "local"].includes(logoMode))
    deny("Invalid logo selection.");
  state.businessProfile = { name, address, email, phone, logoMode };
  state.audit.push({
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    actor: "owner",
    action: "company-profile-update",
    targetId: "business-profile",
  });
  if (state.audit.length > 1000) state.audit.shift();
  return companyProfile(state);
}
const orderFor = (state, id) => {
  const order = state.orders.find((o) => o.id === id);
  if (!order) deny("Order not found.", 404);
  return order;
};
const customerFor = (state, order) => {
  const customer = state.customers.find((c) => c.id === order.customerId);
  if (!customer) deny("Customer record not found.", 409);
  return {
    name: customer.name,
    company: customer.company || "",
    address: customer.address || "",
    email: customer.email || "",
    phone: customer.phone || "",
  };
};
const confirmed = (o) => ["confirmed", "delivered"].includes(o.status);
const financial = (state, o) => {
  const paidCents = sum(
    state.payments.filter((p) => p.orderId === o.id),
    (p) => p.amountCents,
  );
  return {
    totalCents: o.totalCents,
    paidCents,
    outstandingCents: o.totalCents - paidCents,
  };
};
const item = (l) => ({
  sku: l.sku,
  name: l.name,
  size: l.size || "",
  color: l.color || "",
  quantity: l.quantity,
  unitPriceCents: l.priceCents,
  lineTotalCents: l.priceCents * l.quantity,
});
const deliveryMovements = (state, o) =>
  state.movements.filter(
    (m) => m.reason === "delivery" && m.relatedId === o.id && m.delta < 0,
  );
export function documentOptions(state, orderId) {
  const order = orderFor(state, orderId);
  if (order.status === "cancelled") return [];
  const options = [
    { type: "quotation", label: "Quotation", ref: "", date: order.createdAt },
  ];
  if (!confirmed(order)) return options;
  options.push(
    {
      type: "sales-order",
      label: "Sales order",
      ref: "",
      date: order.confirmedAt,
    },
    {
      type: "invoice-draft",
      label: "Invoice draft — not a tax invoice",
      ref: "",
      date: order.confirmedAt,
    },
  );
  const shipments = new Map();
  for (const movement of deliveryMovements(state, order)) {
    if (!shipments.has(movement.reference))
      shipments.set(movement.reference, {
        type: "delivery-note",
        label: "Delivery note · " + movement.reference,
        ref: movement.reference,
        date: movement.createdAt,
      });
  }
  options.push(...shipments.values());
  for (const payment of state.payments.filter((p) => p.orderId === order.id)) {
    options.push({
      type: "payment-receipt",
      label: "Payment receipt · " + payment.reference,
      ref: payment.id,
      date: payment.date,
    });
  }
  return options;
}
export function documentCatalogue(state) {
  return {
    profile: companyProfile(state),
    orders: state.orders
      .slice()
      .reverse()
      .map((o) => ({
        id: o.id,
        number: o.number,
        status: o.status,
        customer:
          state.customers.find((c) => c.id === o.customerId)?.name ||
          "Unknown customer",
        dueDate: o.dueDate,
      })),
  };
}
export function buildDocument(
  state,
  orderId,
  type,
  reference = "",
  demo = true,
) {
  if (typeof reference !== "string" || reference.length > 80)
    deny("Invalid document reference.");
  const order = orderFor(state, orderId);
  if (order.status === "cancelled")
    deny("Cancelled records cannot generate active business documents.", 409);
  if (
    ![
      "quotation",
      "sales-order",
      "invoice-draft",
      "delivery-note",
      "payment-receipt",
    ].includes(type)
  )
    deny("Document type not found.", 404);
  if (type !== "quotation" && !confirmed(order))
    deny("Confirm the quotation before generating this document.", 409);
  if (!["delivery-note", "payment-receipt"].includes(type) && reference)
    deny("Unexpected document reference.");
  const common = {
    type,
    demo,
    profile: companyProfile(state),
    customer: customerFor(state, order),
    orderNumber: order.number,
    status: order.status,
    salesType: order.salesType,
    dueDate: order.dueDate,
    generatedAt: new Date().toISOString(),
    copyNotice:
      "Current record copy — customer and company details reflect the latest saved records.",
  };
  if (type === "quotation") {
    return {
      ...common,
      title: "Quotation",
      reference: order.number,
      date: order.createdAt,
      lines: order.lines.map(item),
      totals: { totalCents: order.totalCents },
      notice:
        order.status === "quote"
          ? "Quotation only — not an order or tax invoice."
          : "Quotation copy for an already confirmed order.",
    };
  }
  if (type === "sales-order" || type === "invoice-draft") {
    return {
      ...common,
      title: type === "sales-order" ? "Sales order" : "Invoice draft",
      reference: order.number,
      date: order.confirmedAt,
      lines: order.lines.map(item),
      totals: financial(state, order),
      notice:
        type === "invoice-draft"
          ? "DRAFT — NOT A TAX INVOICE. No tax calculation, fiscal numbering or tax compliance is implemented."
          : "Confirmed sales order. Payment and delivery records are separate.",
    };
  }
  if (type === "delivery-note") {
    const movements = deliveryMovements(state, order).filter(
      (m) => m.reference === reference,
    );
    if (!movements.length)
      deny("Delivery reference not found for this order.", 404);
    const lines = movements.map((m) => {
      const stock = state.stock.find(
        (s) => s.id === m.stockId && s.kind === "finished",
      );
      const line =
        stock && order.lines.find((l) => l.productId === stock.productId);
      if (!line)
        deny(
          "Cannot reconstruct this delivery from the saved stock record.",
          409,
        );
      return {
        sku: line.sku,
        name: line.name,
        size: line.size || "",
        color: line.color || "",
        quantity: -m.delta,
      };
    });
    return {
      ...common,
      title: "Delivery note",
      reference,
      date: movements[0].createdAt,
      lines,
      deliveredUnits: sum(lines, (l) => l.quantity),
      notice:
        "Quantities on this note apply only to this recorded dispatch. Signature acknowledges receipt of goods.",
    };
  }
  const payment = state.payments.find(
    (p) => p.orderId === order.id && p.id === reference,
  );
  if (!payment) deny("Payment record not found for this order.", 404);
  return {
    ...common,
    title: "Payment receipt",
    reference: payment.reference,
    date: payment.date,
    receipt: { amountCents: payment.amountCents, method: payment.method },
    totals: financial(state, order),
    notice:
      "Acknowledges this recorded payment only. Order totals and balance are as of this print preview. Not a tax invoice.",
  };
}

export function purchaseDocumentOptions(state, purchaseId) {
  const purchase = purchasesOf(state).find((p) => p.id === purchaseId);
  if (!purchase) deny("Purchase order not found.", 404);
  if (purchase.status === "cancelled") return [];
  return [
    {
      type: "purchase-order",
      label:
        purchase.status === "draft" ? "Purchase order draft" : "Purchase order",
      ref: "",
      date: purchase.confirmedAt || purchase.createdAt,
    },
    ...purchaseReceiptsOf(state)
      .filter((r) => r.purchaseId === purchaseId)
      .map((r) => ({
        type: "purchase-receipt",
        label:
          (purchase.category === "outsourced-service"
            ? "Service acceptance"
            : "Goods received note") +
          " · " +
          r.reference,
        ref: r.id,
        date: r.date,
      })),
    ...supplierPaymentsOf(state)
      .filter((r) => r.purchaseId === purchaseId)
      .map((r) => ({
        type: "supplier-payment",
        label: "Supplier payment voucher · " + r.reference,
        ref: r.id,
        date: r.date,
      })),
  ];
}
export function buildPurchaseDocument(
  state,
  id,
  type,
  reference = "",
  demo = true,
) {
  const p = purchasesOf(state).find((p) => p.id === id);
  if (!p) deny("Purchase order not found.", 404);
  if (p.status === "cancelled")
    deny("Cancelled records cannot generate active documents.", 409);
  if (typeof reference !== "string" || reference.length > 80)
    deny("Invalid document reference.");
  const supplier = state.suppliers.find((s) => s.id === p.supplierId);
  if (!supplier) deny("Supplier record not found.", 409);
  const projected = purchaseProjection(state, p),
    common = {
      type,
      demo,
      profile: companyProfile(state),
      partyLabel: "Supplier",
      customer: {
        name: supplier.name,
        email: supplier.email || "",
        phone: supplier.phone || "",
      },
      purchaseNumber: p.number,
      purchaseCategory: p.category,
      status: p.status,
      dueDate: p.dueDate,
      generatedAt: new Date().toISOString(),
      copyNotice:
        "Current record copy — supplier and company details reflect the latest saved records.",
    };
  const item = (l, received = false) => ({
    sku: l.sku,
    name: l.name,
    unit: l.unit,
    quantity: l.quantityMilli / 1000,
    unitPriceCents: l.unitPriceCents,
    lineTotalCents: received ? l.amountCents : l.lineTotalCents,
  });
  if (type === "purchase-order") {
    if (reference) deny("Unexpected document reference.");
    return {
      ...common,
      title: p.status === "draft" ? "Purchase order draft" : "Purchase order",
      reference: p.number,
      date: p.confirmedAt || p.createdAt,
      lines: p.lines.map((l) => item(l)),
      totals: { totalCents: p.totalCents },
      notice:
        p.status === "draft"
          ? "DRAFT — not a confirmed purchase commitment."
          : "Confirmed purchase commitment. Receipts and supplier payments are recorded separately.",
    };
  }
  if (type === "purchase-receipt") {
    const r = purchaseReceiptsOf(state).find(
      (r) => r.purchaseId === id && r.id === reference,
    );
    if (!r) deny("Receipt not found for this purchase.", 404);
    return {
      ...common,
      title:
        p.category === "outsourced-service"
          ? "Service acceptance note"
          : "Goods received note",
      reference: r.reference,
      date: r.date,
      lines: r.lines.map((l) => item(l, true)),
      totals: { totalCents: r.totalCents },
      notice:
        "This receipt covers only the quantities accepted under this reference. Not a tax invoice. Receipt values are rounded cumulative purchase-line amounts.",
    };
  }
  if (type === "supplier-payment") {
    const r = supplierPaymentsOf(state).find(
      (r) => r.purchaseId === id && r.id === reference,
    );
    if (!r) deny("Supplier payment not found for this purchase.", 404);
    return {
      ...common,
      title: "Supplier payment voucher",
      reference: r.reference,
      date: r.date,
      receipt: { amountCents: r.amountCents, method: r.method },
      totals: {
        totalCents: p.totalCents,
        paidCents: projected.paidCents,
        outstandingCents: projected.outstandingCents,
      },
      notice:
        "Internal voucher for this recorded outgoing payment. Not a supplier-issued receipt or tax invoice. Balance is current.",
    };
  }
  deny("Purchase document type not found.", 404);
}

export function documentsRouter(config, repo, csrf) {
  const router = Router();
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (
      !canSalesDocuments(req.session.role) &&
      !canPurchaseDocuments(req.session.role)
    )
      return res.status(403).json({ error: "Document permission required." });
    next();
  });
  router.get(
    "/",
    asyncRoute(async (req, res) => {
      const { state } = await repo.read(),
        canSales = canSalesDocuments(req.session.role),
        canPurchase = canPurchaseDocuments(req.session.role),
        catalogue = documentCatalogue(state);
      res.json({
        profile: catalogue.profile,
        orders: canSales ? catalogue.orders : [],
        purchases: canPurchase
          ? purchasesOf(state)
              .slice()
              .reverse()
              .map((p) => ({
                id: p.id,
                number: p.number,
                status: p.status,
                supplier:
                  state.suppliers.find((s) => s.id === p.supplierId)?.name ||
                  "Unknown supplier",
              }))
          : [],
        canSales,
        canPurchase,
        canEditProfile: req.session.role === "owner",
        demo: config.mode !== "live",
      });
    }),
  );
  router.put(
    "/profile",
    requireOrigin(config),
    csrf,
    asyncRoute(async (req, res) => {
      if (req.session.role !== "owner")
        return res.status(403).json({ error: "Owner permission required." });
      const profile = await repo.mutate((state) =>
        updateCompanyProfile(state, req.body),
      );
      res.json({ profile });
    }),
  );
  router.get(
    "/purchases/:purchaseId",
    asyncRoute(async (req, res) => {
      if (!canPurchaseDocuments(req.session.role))
        return res
          .status(403)
          .json({ error: "Purchase document permission required." });
      const { state } = await repo.read();
      res.json({
        options: purchaseDocumentOptions(state, req.params.purchaseId),
      });
    }),
  );
  router.get(
    "/purchases/:purchaseId/:type",
    asyncRoute(async (req, res) => {
      if (!canPurchaseDocuments(req.session.role))
        return res
          .status(403)
          .json({ error: "Purchase document permission required." });
      const { state } = await repo.read();
      res.json(
        buildPurchaseDocument(
          state,
          req.params.purchaseId,
          req.params.type,
          req.query.ref ?? "",
          config.mode !== "live",
        ),
      );
    }),
  );
  router.get(
    "/:orderId",
    asyncRoute(async (req, res) => {
      if (!canSalesDocuments(req.session.role))
        return res
          .status(403)
          .json({ error: "Sales document permission required." });
      const { state } = await repo.read();
      res.json({ options: documentOptions(state, req.params.orderId) });
    }),
  );
  router.get(
    "/:orderId/:type",
    asyncRoute(async (req, res) => {
      const { state } = await repo.read();
      res.json(
        buildDocument(
          state,
          req.params.orderId,
          req.params.type,
          req.query.ref ?? "",
          config.mode !== "live",
        ),
      );
    }),
  );
  return router;
}
