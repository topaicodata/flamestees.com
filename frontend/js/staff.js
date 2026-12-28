export const roleLabel = (role) =>
  ({
    owner: "Owner",
    sales: "Sales",
    production: "Production",
    inventory: "Inventory / Purchasing",
    finance: "Finance",
  })[role] || role;
export const moduleAccess = (role) =>
  ({
    owner: [
      "Dashboard",
      "Customers",
      "Products",
      "Orders",
      "Production",
      "Inventory",
      "Purchasing",
      "Suppliers",
      "Costing",
      "Finance",
      "Reports",
      "Documents",
      "Staff",
    ],
    sales: ["Dashboard", "Customers", "Products", "Orders", "Documents"],
    production: ["Dashboard", "Production", "Inventory"],
    inventory: [
      "Dashboard",
      "Inventory",
      "Purchasing",
      "Suppliers",
      "Documents",
    ],
    finance: ["Dashboard", "Purchasing", "Costing", "Finance", "Documents"],
  })[role] || [];
const descriptions = {
  sales:
    "Clothing inquiries, customers, quotations, orders, deliveries and sales documents; no costs or payment editing.",
  production:
    "Job stages, material issues, quality control and completed stock receipt; no customer or cost data.",
  inventory:
    "Stock adjustments, suppliers, purchase orders, receipts and purchase documents; no sales or financial reports.",
  finance:
    "Customer and supplier payments, expenses, costing review, finance reports and business documents; no staff or opening-cost edits.",
};
export function staffView(ctx) {
  const {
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
  } = ctx;
  const rows = staffData.accounts;
  const options = Object.keys(descriptions).map((role) => [
    role,
    roleLabel(role),
  ]);
  function pwd(label, name) {
    const x = field(label, name, { type: "password" }),
      f = x.querySelector("input");
    f.minLength = 12;
    f.maxLength = 128;
    f.autocomplete = "new-password";
    return x;
  }
  function confirmPassword(root) {
    const password = val(root, "password");
    if (password !== val(root, "confirm"))
      throw new Error("Passwords do not match.");
    return password;
  }
  function editor(account = null) {
    openEditor(
      account ? "Edit " + account.username : "Create staff account",
      (root) => {
        const g = grid();
        if (!account) g.append(field("Username", "username", { max: 40 }));
        g.append(
          field("Display name", "name", {
            value: account?.name || "",
            max: 100,
          }),
          field("Role", "role", {
            options,
            value: account?.role || "production",
          }),
        );
        if (account) {
          g.append(
            field("Status", "active", {
              options: [
                ["true", "Active"],
                ["false", "Inactive"],
              ],
              value: String(account.active),
            }),
          );
          root.append(
            n(
              "p",
              "notice",
              "Saving changes revokes existing sessions for this account. An inactive account cannot sign in.",
            ),
          );
        } else {
          g.append(
            pwd("Temporary password (12–128 characters)", "password"),
            pwd("Confirm temporary password", "confirm"),
          );
          root.append(
            n(
              "p",
              "subtle",
              "Share the temporary password securely with this staff member. They must change it before accessing any records.",
            ),
          );
        }
        root.append(g);
      },
      (root) =>
        staffAction(
          account ? "/" + encodeURIComponent(account.username) : "",
          account ? "PATCH" : "POST",
          account
            ? {
                name: val(root, "name"),
                role: val(root, "role"),
                active: val(root, "active") === "true",
              }
            : {
                username: val(root, "username"),
                name: val(root, "name"),
                role: val(root, "role"),
                password: confirmPassword(root),
              },
        ),
    );
  }
  function reset(account) {
    openEditor(
      "Reset password · " + account.username,
      (root) => {
        root.append(
          n(
            "p",
            "notice",
            "All existing sessions will be revoked. The staff member must change the new temporary password at next sign-in.",
          ),
          pwd("Temporary password", "password"),
          pwd("Confirm temporary password", "confirm"),
        );
      },
      (root) =>
        staffAction(
          "/" + encodeURIComponent(account.username) + "/reset-password",
          "POST",
          { password: confirmPassword(root) },
        ),
    );
  }
  function history(a) {
    viewDetail(a.username, (r) =>
      r.append(
        detail([
          ["Name", a.name],
          ["Role", roleLabel(a.role)],
          ["Status", a.active ? "Active" : "Inactive"],
          ["Password change", a.mustChange ? "Required" : "Completed"],
        ]),
        panel(
          "Account history",
          table(
            ["Date", "Event", "Role", "Status"],
            a.history
              .slice()
              .reverse()
              .map((e) => [
                new Date(e.at).toLocaleString(),
                e.action.replaceAll("-", " "),
                roleLabel(e.role),
                e.active ? "Active" : "Inactive",
              ]),
          ),
        ),
      ),
    );
  }
  const d = n("div"),
    k = n("div", "kpis");
  k.append(
    kpi("Active staff", rows.filter((a) => a.active).length),
    kpi("Inactive staff", rows.filter((a) => !a.active).length),
    kpi(
      "Awaiting password change",
      rows.filter((a) => a.active && a.mustChange).length,
    ),
  );
  d.append(k);
  if (staffData.legacyProductionEnabled)
    d.append(
      n(
        "p",
        "notice",
        "Legacy shared production key is enabled. After migrating workers to named accounts, remove STAFF_KEY from server configuration and restart.",
      ),
    );
  const top = n("div", "toolbar");
  top.append(
    n("h2", "", "Staff accounts"),
    btn("New staff", () => editor(), "primary"),
  );
  const accountsPanel = panel(
    "",
    top,
    n("p", "staff-swipe subtle", "Swipe the table to see account actions."),
    table(
      ["Name / username", "Role", "Status", "Password", "Actions"],
      rows.map((a) => [
        cell(a.name, a.username),
        roleLabel(a.role),
        a.active ? "Active" : "Inactive",
        a.mustChange ? "Temporary" : "Changed",
        actions(
          btn("Edit", () => editor(a), "small"),
          btn("Reset password", () => reset(a), "small"),
          btn("History", () => history(a), "small"),
        ),
      ]),
    ),
  );
  accountsPanel.classList.add("staff-accounts");
  d.append(
    accountsPanel,
    panel(
      "Role permissions",
      table(
        ["Role", "Allowed access"],
        Object.entries(descriptions).map(([r, description]) => [
          roleLabel(r),
          description,
        ]),
      ),
    ),
    n(
      "p",
      "subtle",
      "The owner login is managed by the server environment; staff cannot create or promote an owner. Usernames are permanent. Deactivate rather than delete accounts to retain history.",
    ),
  );
  return d;
}
