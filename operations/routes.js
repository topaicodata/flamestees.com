import { Router } from "express";
import { asyncRoute, requireOrigin } from "../middleware/errorHandler.js";
import { Inquiry } from "../models/inquiry.js";
import mongoose from "mongoose";
import { execute, projectState } from "./engine.js";
import { documentsRouter } from "./documents.js";
import { buildFinancialReport } from "./finance.js";
import { canSales, canFinance, canAct } from "./access.js";
export function operationsRouter(config, repo, requireAdmin, csrf) {
  const router = Router();
  router.use(requireAdmin);
  router.use((req, res, next) =>
    config.operationsDemo || mongoose.connection.readyState === 1
      ? next()
      : res
          .status(503)
          .json({ error: "Operations database temporarily unavailable." }),
  );
  router.get(
    "/state",
    asyncRoute(async (req, res) => {
      const { state, revision } = await repo.read();
      res.json({
        role: req.session.role,
        mode: config.operationsDemo ? "local-demo" : config.mode,
        revision,
        ...projectState(state, req.session.role),
      });
    }),
  );
  router.get(
    "/inquiry/:id",
    asyncRoute(async (req, res) => {
      if (!canSales(req.session.role))
        return res.status(403).json({ error: "Sales permission required." });
      if (config.operationsDemo || mongoose.connection.readyState !== 1)
        return res.status(503).json({ error: "Inquiries require a database." });
      if (!mongoose.isValidObjectId(req.params.id))
        return res.status(404).json({ error: "Inquiry not found." });
      const inquiry = await Inquiry.findOne({
        _id: req.params.id,
        topic: "clothing",
      }).lean();
      if (!inquiry)
        return res.status(404).json({ error: "Clothing inquiry not found." });
      res.json({
        id: String(inquiry._id),
        name: inquiry.name,
        email: inquiry.email,
        phone: inquiry.phone,
        items: inquiry.items,
        message: inquiry.message,
      });
    }),
  );
  router.get(
    "/finance/report",
    asyncRoute(async (req, res) => {
      res.set("Cache-Control", "no-store");
      if (!canFinance(req.session.role))
        return res.status(403).json({ error: "Finance permission required." });
      const { state } = await repo.read();
      res.json({
        ...buildFinancialReport(state, {
          from: req.query.from,
          to: req.query.to,
          group: req.query.group ?? "day",
        }),
        demo: config.mode !== "live",
      });
    }),
  );
  router.use("/documents", documentsRouter(config, repo, csrf));
  router.post(
    "/actions/:action",
    requireOrigin(config),
    csrf,
    asyncRoute(async (req, res) => {
      if (!canAct(req.session.role, req.params.action))
        return res
          .status(403)
          .json({ error: "Permission required for this action." });
      // Do not trust an arbitrary inquiry ID or allow direct foreign-record association.
      if (req.params.action === "quote-create" && req.body?.inquiryId) {
        if (!canSales(req.session.role))
          return res.status(403).json({ error: "Sales permission required." });
        if (
          config.operationsDemo ||
          !mongoose.isValidObjectId(req.body.inquiryId) ||
          !(await Inquiry.exists({
            _id: req.body.inquiryId,
            topic: "clothing",
          }))
        )
          return res
            .status(400)
            .json({ error: "Select an existing clothing inquiry." });
      }
      const x = await repo.mutate((s) =>
        execute(
          s,
          req.params.action,
          req.body,
          req.session.role,
          req.staff ? { id: req.staff._id, name: req.staff.name } : null,
        ),
      );
      res.status(200).json({ ok: true, id: x.id });
    }),
  );
  return router;
}
