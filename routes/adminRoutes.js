import { Router } from "express";
import { adminCmsRouter } from "../cms/routes.js";
import session from "express-session";
import MongoStore from "connect-mongo";
import { createHash, timingSafeEqual, randomBytes } from "node:crypto";
import { Inquiry } from "../models/inquiry.js";
import { loginLimit } from "../middleware/rateLimiter.js";
import { asyncRoute, requireOrigin } from "../middleware/errorHandler.js";
import mongoose from "mongoose";
import { operationsRouter } from "../operations/routes.js";
import { memoryRepository, mongoRepository } from "../operations/repository.js";
import { makeDemoState } from "../operations/demoData.js";
import { canSales } from "../operations/access.js";
import {
  memoryStaffRepository,
  mongoStaffRepository,
  staffService,
} from "../administration/staff.js";

const hash = (value) => createHash("sha256").update(value).digest();
const regenerate = (req) =>
  new Promise((resolve, reject) =>
    req.session.regenerate((error) => (error ? reject(error) : resolve())),
  );
const save = (req) =>
  new Promise((resolve, reject) =>
    req.session.save((error) => (error ? reject(error) : resolve())),
  );

export function makeAdminRouter(config, connection, cmsRepo) {
  const router = Router();
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  if (!config.adminKey || (!connection && !config.operationsDemo)) {
    router.use((req, res) =>
      res
        .status(503)
        .json({
          error:
            "Admin portal is disabled. Configure MongoDB and admin credentials.",
        }),
    );
    return router;
  }
  router.use(
    session({
      name: "bis.sid",
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      ...(connection
        ? {
            store: MongoStore.create({
              client: connection.getClient(),
              dbName: config.databaseName,
              collectionName: "adminSessions",
            }),
          }
        : {}),
      cookie: {
        httpOnly: true,
        secure: config.production,
        sameSite: "lax",
        maxAge: 8 * 60 * 60 * 1000,
      },
    }),
  );
  const expected = hash(config.adminKey);
  const staffExpected = config.staffKey ? hash(config.staffKey) : null;
  const staff = staffService(
    config.operationsDemo ? memoryStaffRepository() : mongoStaffRepository(),
  );
  // Read the current per-account authorization version on every authenticated request.
  // Disabling, resetting, changing role or changing password invalidates older sessions.
  router.use(
    asyncRoute(async (req, res, next) => {
      if (req.session?.staffId) {
        req.staff = await staff.validate(
          req.session.staffId,
          req.session.staffVersion,
        );
        if (!req.staff) {
          await regenerate(req);
        }
      }
      next();
    }),
  );
  const signedIn = (req) =>
    req.session.admin === true &&
    (req.session.staffId
      ? !!req.staff && req.staff.role === req.session.role
      : req.session.role === "owner" ||
        (req.session.role === "production" && !!staffExpected));
  const requireSignedIn = (req, res, next) =>
    signedIn(req)
      ? next()
      : res.status(401).json({ error: "Sign in required." });
  const requireAdmin = (req, res, next) =>
    requireSignedIn(req, res, () =>
      req.staff?.mustChange
        ? res
            .status(403)
            .json({
              error: "Change your temporary password before using Operations.",
            })
        : next(),
    );
  const requireOwner = (req, res, next) =>
    req.session.role === "owner"
      ? next()
      : res.status(403).json({ error: "Owner permission required." });
  const requireSales = (req, res, next) =>
    canSales(req.session.role)
      ? next()
      : res.status(403).json({ error: "Sales permission required." });
  const requireDatabase = (req, res, next) =>
    connection && mongoose.connection.readyState === 1
      ? next()
      : res
          .status(503)
          .json({ error: "Live inquiries are unavailable in local demo." });
  const csrf = (req, res, next) =>
    req.get("x-csrf-token") && req.get("x-csrf-token") === req.session.csrf
      ? next()
      : res.status(403).json({ error: "Invalid session token." });
  const sessionData = (req) =>
    signedIn(req)
      ? {
          authenticated: true,
          role: req.session.role,
          csrf: req.session.csrf,
          username: req.staff?._id ?? null,
          name:
            req.staff?.name ??
            (req.session.role === "owner" ? "Owner" : "Legacy production"),
          mustChangePassword: !!req.staff?.mustChange,
        }
      : { authenticated: false, role: null, csrf: null };
  async function signIn(req, role, account = null) {
    await regenerate(req);
    req.session.admin = true;
    req.session.role = role;
    if (account) {
      req.session.staffId = account._id;
      req.session.staffVersion = account.authVersion;
    }
    req.staff = account;
    req.session.csrf = randomBytes(32).toString("hex");
    await save(req);
  }
  router.get("/session", (req, res) => res.json(sessionData(req)));
  router.post(
    "/login",
    requireOrigin(config),
    loginLimit,
    asyncRoute(async (req, res) => {
      if (req.body?.username !== undefined && req.body.username !== "") {
        const account = await staff.authenticate(
          req.body.username,
          req.body.password,
        );
        if (!account)
          return res.status(401).json({ error: "Invalid credentials." });
        await signIn(req, account.role, account);
        return res.json(sessionData(req));
      }
      const key = req.body?.key;
      if (typeof key !== "string" || key.length > 256)
        return res.status(401).json({ error: "Invalid credentials." });
      const candidate = hash(key.trim()),
        owner = timingSafeEqual(candidate, expected),
        legacy = staffExpected
          ? timingSafeEqual(candidate, staffExpected)
          : false;
      if (!owner && !legacy)
        return res.status(401).json({ error: "Invalid credentials." });
      await signIn(req, owner ? "owner" : "production");
      res.json(sessionData(req));
    }),
  );
  router.post(
    "/logout",
    requireOrigin(config),
    requireSignedIn,
    csrf,
    asyncRoute(async (req, res) => {
      await new Promise((resolve, reject) =>
        req.session.destroy((error) => (error ? reject(error) : resolve())),
      );
      res.clearCookie("bis.sid", {
        httpOnly: true,
        secure: config.production,
        sameSite: "lax",
      });
      res.json({ authenticated: false });
    }),
  );
  router.post(
    "/password",
    requireOrigin(config),
    requireSignedIn,
    csrf,
    loginLimit,
    asyncRoute(async (req, res) => {
      if (!req.staff)
        return res
          .status(403)
          .json({
            error: "Owner and legacy keys are managed in server configuration.",
          });
      const account = await staff.changePassword(
        req.staff._id,
        req.staff.authVersion,
        req.body,
      );
      await signIn(req, account.role, account);
      res.json(sessionData(req));
    }),
  );
  router.get(
    "/staff",
    requireAdmin,
    requireOwner,
    asyncRoute(async (req, res) =>
      res.json({
        accounts: await staff.list(),
        legacyProductionEnabled: !!staffExpected,
      }),
    ),
  );
  router.post(
    "/staff",
    requireOrigin(config),
    requireAdmin,
    requireOwner,
    csrf,
    asyncRoute(async (req, res) =>
      res.status(201).json({ account: await staff.create(req.body) }),
    ),
  );
  router.patch(
    "/staff/:username",
    requireOrigin(config),
    requireAdmin,
    requireOwner,
    csrf,
    asyncRoute(async (req, res) =>
      res.json({ account: await staff.update(req.params.username, req.body) }),
    ),
  );
  router.post(
    "/staff/:username/reset-password",
    requireOrigin(config),
    requireAdmin,
    requireOwner,
    csrf,
    asyncRoute(async (req, res) =>
      res.json({ account: await staff.reset(req.params.username, req.body) }),
    ),
  );
  router.get(
    "/inquiries",
    requireAdmin,
    requireSales,
    requireDatabase,
    asyncRoute(async (req, res) => {
      const page = Math.max(
        1,
        Math.min(10000, Number.parseInt(req.query.page, 10) || 1),
      );
      const filter = {
        ...(req.session.role === "sales" ? { topic: "clothing" } : {}),
        ...(["new", "contacted", "closed"].includes(req.query.status)
          ? { status: req.query.status }
          : {}),
      };
      const [inquiries, total] = await Promise.all([
        Inquiry.find(filter)
          .sort({ createdAt: -1 })
          .skip((page - 1) * 25)
          .limit(25)
          .lean(),
        Inquiry.countDocuments(filter),
      ]);
      res.json({
        inquiries,
        total,
        page,
        pages: Math.max(1, Math.ceil(total / 25)),
      });
    }),
  );
  router.patch(
    "/inquiries/:id/status",
    requireOrigin(config),
    requireAdmin,
    requireSales,
    csrf,
    requireDatabase,
    asyncRoute(async (req, res) => {
      if (
        !mongoose.isValidObjectId(req.params.id) ||
        !["new", "contacted", "closed"].includes(req.body?.status)
      ) {
        return res.status(400).json({ error: "Invalid inquiry or status." });
      }
      const updated = await Inquiry.findOneAndUpdate(
        {
          _id: req.params.id,
          ...(req.session.role === "sales" ? { topic: "clothing" } : {}),
        },
        { $set: { status: req.body.status } },
        { new: true, runValidators: true },
      );
      if (!updated)
        return res.status(404).json({ error: "Inquiry not found." });
      res.json({ status: updated.status });
    }),
  );
  router.use(
    "/cms",
    adminCmsRouter(config, cmsRepo, requireAdmin, requireOwner, csrf),
  );
  const repo = config.operationsDemo
    ? memoryRepository(makeDemoState())
    : mongoRepository();
  router.use("/operations", operationsRouter(config, repo, requireAdmin, csrf));
  return router;
}
