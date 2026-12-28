// The API enforces role permissions; UI controls reflect the same action policy.
export function purchasingView(ctx) {
  const {
    state,
    canBuy = true,
    canPay = true,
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
  } = ctx;
  const categories = [
    ["raw-material", "Raw materials"],
    ["finished-product", "Finished products"],
    ["outsourced-service", "Outsourced manufacturing services"],
  ];
  const categoryLabel = (v) => categories.find(([key]) => key === v)?.[1] || v;
  const supplierName = (id) =>
    state.suppliers.find((s) => s.id === id)?.name || "Unknown supplier";
  const date = () =>
    new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const today = () => new Date().toISOString().slice(0, 10);
  const quantity = (m) => String(m / 1000);
  const price = (c) => (c / 100).toFixed(2);
  const methods = ["cash", "bank", "wallet", "other"].map((v) => [
    v,
    v[0].toUpperCase() + v.slice(1),
  ]);
  const purchases = state.purchases || [],
    receipts = state.purchaseReceipts || [],
    payments = state.supplierPayments || [];
  const summary = state.summary.purchasing || {};
  const link = (p, type, ref = "", label = "Print") => {
    const a = n("a", "document-link", label);
    a.href =
      "/documents.html?" +
      new URLSearchParams({ purchase: p.id, type, ...(ref ? { ref } : {}) });
    return a;
  };
  function supplierOptions(category) {
    const types =
      category === "outsourced-service"
        ? ["manufacturer", "both"]
        : category === "finished-product"
          ? ["material", "finished", "both"]
          : ["material", "both"];
    return state.suppliers
      .filter((s) => types.includes(s.type))
      .map((s) => [s.id, s.name]);
  }
  function editor(p = null) {
    openEditor(
      p ? "Edit purchase draft" : "New purchase order",
      (root) => {
        const g = grid();
        g.append(
          field("Purchase category", "category", {
            options: categories,
            value: p?.category || "raw-material",
          }),
          field("Supplier", "supplierId", {
            options: supplierOptions(p?.category || "raw-material"),
            value: p?.supplierId || "",
          }),
          field("Expected receipt date", "dueDate", {
            type: "date",
            value: p?.dueDate || date(),
          }),
          field("Internal notes", "notes", {
            type: "textarea",
            required: false,
            value: p?.notes || "",
            max: 1000,
            full: true,
          }),
        );
        const lines = n("div", "purchase-lines"),
          hint = n("p", "subtle"),
          add = btn("Add line", () => addLine(), "small");
        root.append(g, hint, lines, add);
        const category = () => val(root, "category"),
          supplier = () => val(root, "supplierId");
        const refreshHint = () => {
          hint.textContent =
            category() === "outsourced-service"
              ? "Select an outsourced production job assigned to this supplier. Accepted services add job costs, not stock."
              : "Select an existing raw material or finished SKU. Actual receipts increase stock.";
        };
        function addLine(line = {}) {
          const row = n("div", "purchase-line panel"),
            fields = grid(),
            service = category() === "outsourced-service";
          if (service) {
            const jobs = state.jobs.filter(
              (j) =>
                j.manufacturing === "outsourced" &&
                j.supplierId === supplier() &&
                j.stage !== "cancelled",
            );
            fields.append(
              field("Outsourced job", "jobId", {
                options: jobs.map((j) => [
                  j.id,
                  j.number +
                    " · " +
                    (state.products.find((p) => p.id === j.productId)?.name ||
                      "SKU"),
                ]),
                value: line.jobId || "",
                full: true,
              }),
              field("Service description", "description", {
                value: line.name || "",
                max: 120,
              }),
              field("Service unit (pcs, hours, jobs)", "unit", {
                value: line.unit || "pcs",
                max: 20,
              }),
            );
          } else {
            const kind = category() === "raw-material" ? "raw" : "finished";
            fields.append(
              field("Stock item", "stockId", {
                options: state.stock
                  .filter((s) => s.kind === kind)
                  .map((s) => [
                    s.id,
                    s.code + " · " + s.name + " (" + s.unit + ")",
                  ]),
                value: line.stockId || "",
                full: true,
              }),
            );
          }
          const whole = category() === "finished-product";
          fields.append(
            field("Ordered quantity", "quantity", {
              type: "number",
              min: whole ? 1 : 0.001,
              step: whole ? 1 : 0.001,
              value: line.quantityMilli ? quantity(line.quantityMilli) : "1",
            }),
            field("Unit cost (NPR)", "unitPrice", {
              type: "number",
              min: 0.01,
              step: 0.01,
              value: line.unitPriceCents ? price(line.unitPriceCents) : "",
            }),
          );
          row.append(
            fields,
            btn(
              "Remove line",
              () => {
                if (lines.children.length > 1) {
                  row.remove();
                  add.disabled = false;
                }
              },
              "small danger",
            ),
          );
          lines.append(row);
          if (lines.children.length >= 40) add.disabled = true;
        }
        function reset() {
          lines.replaceChildren();
          add.disabled = false;
          refreshHint();
          addLine();
        }
        root.querySelector("[name=category]").addEventListener("change", () => {
          const select = root.querySelector("[name=supplierId]");
          select.replaceChildren(new Option("Select…", ""));
          for (const [id, name] of supplierOptions(category()))
            select.add(new Option(name, id));
          reset();
        });
        root
          .querySelector("[name=supplierId]")
          .addEventListener("change", () => {
            if (category() === "outsourced-service") reset();
          });
        refreshHint();
        if (p) p.lines.forEach(addLine);
        else addLine();
      },
      (root) => {
        const payload = {
          ...values(root, ["category", "supplierId", "dueDate", "notes"]),
          lines: [...root.querySelectorAll(".purchase-line")].map((r) =>
            values(r, [
              "stockId",
              "jobId",
              "description",
              "unit",
              "quantity",
              "unitPrice",
            ]),
          ),
        };
        if (p) payload.id = p.id;
        return perform(p ? "purchase-update" : "purchase-create", payload);
      },
    );
  }
  function receive(p) {
    const remaining = p.lines.filter((l) => l.receivedMilli < l.quantityMilli);
    openEditor(
      p.category === "outsourced-service"
        ? "Accept outsourced services"
        : "Receive purchased goods",
      (root) => {
        const g = grid();
        g.append(
          field("Unique receipt reference", "reference", { max: 80 }),
          field("Receipt date", "date", { type: "date", value: today() }),
          field("Internal notes", "notes", {
            type: "textarea",
            required: false,
            max: 1000,
            full: true,
          }),
        );
        root.append(g);
        root.append(
          n(
            "p",
            "subtle",
            "Enter only the quantity received now. Leave other lines blank.",
          ),
        );
        for (const l of remaining) {
          const whole = p.category === "finished-product",
            f = field(
              l.name +
                " · remaining " +
                quantity(l.quantityMilli - l.receivedMilli) +
                " " +
                l.unit,
              "line-" + l.id,
              {
                type: "number",
                min: whole ? 1 : 0.001,
                step: whole ? 1 : 0.001,
                required: false,
              },
            );
          f.querySelector("input").max = quantity(
            l.quantityMilli - l.receivedMilli,
          );
          root.append(f);
        }
      },
      (root) =>
        perform("purchase-receive", {
          id: p.id,
          ...values(root, ["reference", "date", "notes"]),
          lines: remaining
            .map((l) => ({ lineId: l.id, quantity: val(root, "line-" + l.id) }))
            .filter((l) => l.quantity !== ""),
        }),
    );
  }
  function pay(p) {
    openEditor(
      "Record supplier payment · " + p.number,
      (root) => {
        root.append(
          n(
            "p",
            "subtle",
            "Remaining commitment: " +
              money(p.outstandingCents) +
              ". Advances are allowed. Do not record this payment again as a manual expense.",
          ),
        );
        const g = grid();
        g.append(
          field("Amount (NPR)", "amount", {
            type: "number",
            min: 0.01,
            step: 0.01,
            value: price(p.outstandingCents),
          }),
          field("Payment method", "method", { options: methods }),
          field("Unique payment reference", "reference", { max: 80 }),
          field("Payment date", "date", { type: "date", value: today() }),
          field("Internal notes", "notes", {
            type: "textarea",
            required: false,
            max: 1000,
            full: true,
          }),
        );
        g.querySelector("[name=amount]").max = price(p.outstandingCents);
        root.append(g);
      },
      (root) =>
        perform("purchase-pay", {
          id: p.id,
          ...values(root, ["amount", "method", "reference", "date", "notes"]),
        }),
    );
  }
  function show(p) {
    viewDetail(p.number, (root) => {
      root.append(
        detail([
          ["Supplier", supplierName(p.supplierId)],
          ["Category", categoryLabel(p.category)],
          ["Status", p.status],
          ["Expected receipt", p.dueDate],
          ["Purchase total", money(p.totalCents)],
          ["Received value", money(p.receivedCents)],
          ["Supplier payments", money(p.paidCents)],
          ["Remaining commitment", money(p.outstandingCents)],
          ["Received payable", money(Math.max(0, p.receivedBalanceCents))],
          [
            "Advance against unreceived goods/services",
            money(Math.max(0, -p.receivedBalanceCents)),
          ],
          ["Notes", p.notes || "—"],
        ]),
      );
      if (p.status !== "cancelled")
        root.append(link(p, "purchase-order", "", "Print purchase order"));
      root.append(
        panel(
          "Purchase lines",
          table(
            ["Item / service", "Ordered", "Received", "Unit cost", "Amount"],
            p.lines.map((l) => [
              cell(l.name, l.sku),
              quantity(l.quantityMilli) + " " + l.unit,
              quantity(l.receivedMilli) + " " + l.unit,
              money(l.unitPriceCents),
              money(l.lineTotalCents),
            ]),
          ),
        ),
        panel(
          "Receipt / service acceptance history",
          table(
            ["Date", "Reference", "Value", "Document"],
            receipts
              .filter((r) => r.purchaseId === p.id)
              .map((r) => [
                r.date,
                r.reference,
                money(r.totalCents),
                link(p, "purchase-receipt", r.id, "Print receipt"),
              ]),
          ),
        ),
        panel(
          "Supplier payment history",
          table(
            ["Date", "Reference", "Method", "Amount", "Document"],
            payments
              .filter((r) => r.purchaseId === p.id)
              .map((r) => [
                r.date,
                r.reference,
                r.method,
                money(r.amountCents),
                link(p, "supplier-payment", r.id, "Print voucher"),
              ]),
          ),
        ),
      );
    });
  }
  function row(p) {
    const open = ["ordered", "partial", "received"].includes(p.status);
    return [
      cell(p.number, supplierName(p.supplierId)),
      categoryLabel(p.category),
      pill(p.status),
      p.dueDate,
      money(p.totalCents),
      money(p.paidCents),
      money(p.outstandingCents),
      actions(
        btn("Details", () => show(p), "small"),
        canBuy && p.status === "draft" && btn("Edit", () => editor(p), "small"),
        canBuy &&
          p.status === "draft" &&
          btn(
            "Confirm",
            () =>
              confirmAction("Confirm " + p.number, "purchase-confirm", {
                id: p.id,
              }),
            "small primary",
          ),
        canBuy &&
          ["ordered", "partial"].includes(p.status) &&
          btn("Receive", () => receive(p), "small primary"),
        canPay &&
          open &&
          p.outstandingCents > 0 &&
          btn("Pay", () => pay(p), "small"),
        canBuy &&
          ["draft", "ordered"].includes(p.status) &&
          !p.paidCents &&
          !receipts.some((r) => r.purchaseId === p.id) &&
          btn(
            "Cancel",
            () =>
              confirmAction("Cancel " + p.number, "purchase-cancel", {
                id: p.id,
              }),
            "small danger",
          ),
      ),
    ];
  }
  const d = n("div", "purchase-view"),
    cards = n("div", "kpis");
  cards.append(
    kpi("Open purchases", summary.openPurchases ?? 0),
    kpi("Supplier commitments due", money(summary.supplierOutstandingCents)),
    kpi("Received payable", money(summary.receivedPayableCents)),
    kpi("Advances", money(summary.advanceCents)),
  );
  d.append(
    cards,
    n(
      "p",
      "purchase-swipe subtle",
      "Swipe wide tables to see all columns and actions.",
    ),
    listPanel(
      "Purchase orders",
      canBuy ? [btn("New purchase", () => editor(), "primary")] : [],
      () =>
        table(
          [
            "Purchase / supplier",
            "Category",
            "Status",
            "Expected",
            "Total",
            "Paid",
            "Remaining",
            "Actions",
          ],
          matching(purchases, (p) => [
            p.number,
            supplierName(p.supplierId),
            categoryLabel(p.category),
            p.status,
          ])
            .slice()
            .reverse()
            .map(row),
        ),
    ),
  );
  d.append(
    panel(
      "Supplier balances",
      table(
        [
          "Supplier",
          "Confirmed purchases",
          "Received value",
          "Paid",
          "Commitment due",
          "Received payable",
          "Advances",
        ],
        (state.supplierBalances || []).map((s) => [
          supplierName(s.supplierId),
          money(s.committedCents),
          money(s.receivedCents),
          money(s.paidCents),
          money(s.outstandingCents),
          money(s.payableCents),
          money(s.advanceCents),
        ]),
      ),
    ),
    panel(
      "Low-stock alerts",
      table(
        ["Code / item", "On hand", "Reorder threshold"],
        state.stock
          .filter((s) => s.quantity <= s.reorderLevel)
          .map((s) => [
            cell(s.code, s.name),
            s.quantity + " " + s.unit,
            s.reorderLevel + " " + s.unit,
          ]),
      ),
    ),
    n(
      "p",
      "subtle",
      "Purchases show commitments, accepted value and supplier cash payments separately. Stock receipts contribute their actual receipt value to the weighted-average inventory pool; unknown opening values remain unknown. See Costing. Accepted outsourced services are included in linked job costs. Do not enter supplier payments again as expenses.",
    ),
  );
  return d;
}
