// Fixed role policy for the single-business MVP. Unknown roles/actions deny by default.
export const STAFF_ROLES = Object.freeze([
  "sales",
  "production",
  "inventory",
  "finance",
]);
export const ROLES = Object.freeze(["owner", ...STAFF_ROLES]);
const sales = [
  "customer-create",
  "customer-update",
  "quote-create",
  "quote-update",
  "order-confirm",
  "order-cancel",
  "order-deliver",
];
const inventory = [
  "material-create",
  "stock-adjust",
  "supplier-create",
  "purchase-create",
  "purchase-update",
  "purchase-confirm",
  "purchase-cancel",
  "purchase-receive",
];
const finance = ["payment-create", "expense-create", "purchase-pay"];
const allowed = {
  sales: new Set(sales),
  production: new Set(["job-stage", "job-qc", "material-issue"]),
  inventory: new Set(inventory),
  finance: new Set(finance),
};
export const canAct = (role, action) =>
  role === "owner" || (allowed[role]?.has(action) ?? false);
export const canSales = (role) => ["owner", "sales"].includes(role);
export const canFinance = (role) => ["owner", "finance"].includes(role);
export const canSalesDocuments = (role) =>
  ["owner", "sales", "finance"].includes(role);
export const canPurchaseDocuments = (role) =>
  ["owner", "inventory", "finance"].includes(role);
