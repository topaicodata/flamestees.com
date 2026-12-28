export function costingView(ctx) {
  const {
    state,
    canEdit = true,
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
  } = ctx;
  const data = state.costing || {
    inventory: [],
    jobs: [],
    valuationEntries: [],
  };
  const amount = (v) => (v == null ? "Unknown" : money(v));
  const unit = (v) =>
    v == null
      ? "Unknown"
      : new Intl.NumberFormat("en-NP", {
          style: "currency",
          currency: "NPR",
          maximumFractionDigits: 4,
        }).format(v / 100);
  const link = n("a", "document-link", "Open financial reports");
  link.href = "/finance.html";
  function opening(item) {
    openEditor(
      "Value current stock · " + item.code,
      (root) => {
        root.append(
          n(
            "p",
            "subtle",
            "Current quantity: " +
              item.quantity +
              " " +
              item.unit +
              ". Enter the weighted opening cost for this entire on-hand pool. Existing movement history will not change.",
          ),
        );
        const g = grid();
        g.append(
          field("Verified unit cost (NPR)", "unitCost", {
            type: "number",
            min: 0,
            step: 0.01,
          }),
          field("Valuation basis", "note", {
            type: "textarea",
            max: 250,
            full: true,
          }),
        );
        root.append(g);
      },
      (root) =>
        perform("stock-opening-cost", {
          stockId: item.stockId,
          expectedQuantity: item.quantity,
          unitCost: val(root, "unitCost"),
          note: val(root, "note"),
        }),
    );
  }
  function review(j) {
    openEditor(
      "Approve job cost · " + j.number,
      (root) => {
        root.append(
          detail([
            ["Priced material issues", money(j.materialCents)],
            ["Manual job expenses", money(j.expenseCents)],
            ["Accepted outsourced services", money(j.serviceCents)],
            ["Unpriced issues", j.unknownMaterialIssues],
            ["QC accepted", j.accepted],
            [
              "QC rejected",
              state.jobs.find((x) => x.id === j.id)?.qc?.rejected ?? "—",
            ],
          ]),
        );
        if (j.unknownMaterialIssues)
          root.append(
            field(
              "Verified total cost of unpriced material issues (NPR)",
              "historicalIssueCost",
              { type: "number", min: 0, step: 0.01 },
            ),
          );
        root.append(
          field("Review basis", "basis", {
            type: "textarea",
            max: 250,
            full: true,
          }),
        );
        const label = n("label", "review-check"),
          check = n("input");
        check.type = "checkbox";
        check.name = "reviewed";
        check.required = true;
        label.append(
          check,
          n(
            "span",
            "",
            "I have recorded all job costs, including any allocated overhead, and checked that material and service expenses are not duplicated.",
          ),
        );
        root.append(
          label,
          n(
            "p",
            "subtle",
            "If costs change or QC is updated, approval must be repeated. Complete the job in Production after approval. The cost is locked on completion.",
          ),
        );
      },
      (root) =>
        perform("job-cost-approve", {
          id: j.id,
          historicalIssueCost: val(root, "historicalIssueCost"),
          basis: val(root, "basis"),
          reviewed: root.querySelector("[name=reviewed]").checked,
        }),
    );
  }
  const unknown = data.inventory.filter((i) => i.valueCents === null).length,
    knownTotal = data.inventory.reduce((t, i) => t + (i.valueCents ?? 0), 0);
  const d = n("div", "costing-view"),
    cards = n("div", "kpis");
  cards.append(
    kpi("Known inventory value", money(knownTotal)),
    kpi("Unvalued stock items", unknown),
    kpi(
      "Jobs awaiting cost review",
      data.jobs.filter((j) => j.stage === "qc" && !j.approved).length,
    ),
    kpi(
      "Completed jobs with unknown cost",
      data.jobs.filter(
        (j) => j.stage === "completed" && j.frozen?.totalCents == null,
      ).length,
    ),
  );
  d.append(
    cards,
    link,
    n(
      "p",
      "subtle",
      "Current valuation pool uses moving weighted-average cost. Unknown stock must be valued manually before reliable cost of goods sold can be calculated. Existing movements and sales are never rewritten.",
    ),
    panel(
      "Inventory valuation",
      table(
        [
          "Stock / item",
          "On hand",
          "Average unit cost",
          "Stock value",
          "Action",
        ],
        data.inventory.map((i) => [
          cell(i.code, i.name),
          i.quantity + " " + i.unit,
          i.quantity === 0 ? "—" : unit(i.averageUnitCents),
          amount(i.valueCents),
          canEdit && i.quantity > 0 && i.valueCents === null
            ? btn("Set opening cost", () => opening(i), "small primary")
            : "—",
        ]),
      ),
    ),
  );
  d.append(
    panel(
      "Production costing",
      table(
        [
          "Job",
          "Stage",
          "Material issues",
          "Manual costs",
          "Services",
          "Approved / frozen cost",
          "Unit cost",
          "Action",
        ],
        data.jobs.map((j) => {
          const current = state.jobs.find((x) => x.id === j.id),
            canReview =
              j.stage === "qc" &&
              current?.qc?.rework === 0 &&
              !j.openServicePurchases.length;
          return [
            cell(
              j.number,
              state.products.find((p) => p.id === j.productId)?.name || "",
            ),
            j.stage,
            cell(
              money(j.materialCents),
              j.unknownMaterialIssues
                ? j.unknownMaterialIssues + " unpriced issue(s)"
                : "",
            ),
            money(j.expenseCents),
            money(j.serviceCents),
            j.stage === "completed"
              ? amount(j.frozen?.totalCents)
              : j.approved
                ? money(j.approvedTotalCents)
                : "Not approved",
            unit(j.unitCostCents),
            actions(
              canEdit &&
                canReview &&
                btn(
                  j.approved ? "Review again" : "Approve cost",
                  () => review(j),
                  "small primary",
                ),
              btn(
                "Details",
                () =>
                  viewDetail(j.number, (r) =>
                    r.append(
                      detail([
                        ["Approved", j.approved ? "Yes" : "No"],
                        [
                          "Open service purchases",
                          j.openServicePurchases.join(", ") || "None",
                        ],
                        ["Unpriced material issue(s)", j.unknownMaterialIssues],
                        ["Frozen total", amount(j.frozen?.totalCents)],
                        [
                          "Accepted units",
                          j.frozen?.accepted ?? j.accepted ?? "—",
                        ],
                        [
                          "Historical issue cost",
                          amount(
                            j.frozen?.historicalIssueCostCents ??
                              j.historicalIssueCostCents,
                          ),
                        ],
                        ...Object.entries(j.manualBreakdown).map(
                          ([name, v]) => ["Manual " + name, money(v)],
                        ),
                      ]),
                      n(
                        "p",
                        "subtle",
                        "Completed job cost is fixed. Subsequent service acceptance/manual costs are period costs, not retroactively added to stock.",
                      ),
                    ),
                  ),
                "small",
              ),
            ),
          ];
        }),
      ),
    ),
  );
  d.append(
    panel(
      "Opening valuation history",
      table(
        ["Date", "Stock", "Quantity", "Unit cost", "Value", "Basis"],
        data.valuationEntries
          .slice()
          .reverse()
          .map((e) => [
            new Date(e.createdAt).toLocaleDateString(),
            data.inventory.find((i) => i.stockId === e.stockId)?.code || "—",
            e.quantity,
            unit(e.unitCents),
            money(e.totalCents),
            e.note,
          ]),
      ),
    ),
  );
  return d;
}
