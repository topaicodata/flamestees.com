import "dotenv/config";
import express from "express";
import compression from "compression";
import helmet from "helmet";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { getConfig } from "./app/productionConfig.js";
import { DBconnect } from "./app/db.js";
import { configureCatalogue } from "./services/productService.js";
import { memoryCmsRepository, mongoCmsRepository } from "./cms/repository.js";
import { publicCmsRouter } from "./cms/routes.js";
import { productRouter } from "./routes/productRoutes.js";
import { makeInquiryRouter } from "./routes/inquiryRoutes.js";
import { makeAdminRouter } from "./routes/adminRoutes.js";
import { inquiriesEnabled } from "./services/inquiryService.js";
import { publicLimit } from "./middleware/rateLimiter.js";
import { errorHandler } from "./middleware/errorHandler.js";

const config = getConfig();
const connection = await DBconnect(config).catch((error) => {
  console.error("Database startup failed:", error.name);
  process.exit(1);
});
configureCatalogue(config);
const cmsRepo = connection ? mongoCmsRepository() : memoryCmsRepository();
const app = express();
const frontend = fileURLToPath(new URL("./frontend/", import.meta.url));

// Render terminates HTTPS at a reverse proxy. Trust only the configured proxy hop.
if (config.proxy) app.set("trust proxy", config.proxy);
app.disable("x-powered-by");
if (config.mode === "demo")
  app.use((req, res, next) => {
    res.set("X-Robots-Tag", "noindex, nofollow");
    next();
  });
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: config.production ? [] : null,
      },
    },
    referrerPolicy: { policy: "same-origin" },
    strictTransportSecurity: config.production ? undefined : false,
  }),
);
app.use(compression());
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.use(express.json({ limit: "24kb", strict: true }));
app.use("/api", publicLimit);
app.get("/api/health", (req, res) =>
  res.status(config.mongoUri && !inquiriesEnabled() ? 503 : 200).json({
    status: config.mongoUri && !inquiriesEnabled() ? "unavailable" : "ok",
  }),
);
app.get("/api/config", (req, res) =>
  res.json({
    mode: config.mode,
    inquiriesEnabled: inquiriesEnabled(),
    trekUrl: config.trekUrl,
  }),
);
app.use("/api/products", productRouter);
app.use("/api/inquiries", makeInquiryRouter(config));
app.use("/api/admin", makeAdminRouter(config, connection, cmsRepo));
app.use("/api", publicCmsRouter(cmsRepo));
app.use("/api", (req, res) =>
  res.status(404).json({ error: "API route not found." }),
);

// Only the frontend is public. Revalidate code and don't cache private screens.
const privatePath = /^\/(?:admin|operations|documents|finance)(?:\.html)?\/?$/i;
const privateScript =
  /^\/js\/(?:admin|operations|staff|documents|purchasing|costing|finance)\.js$/i;
const headersFor = (res, p) => {
  if (privatePath.test(p) || privateScript.test(p)) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
  } else if (/\.(?:html|js|css)$/i.test(p) || !path.extname(p))
    res.setHeader("Cache-Control", "no-cache, must-revalidate");
};
app.use((req, res, next) => {
  headersFor(res, req.path);
  next();
});
app.use(
  express.static(frontend, {
    dotfiles: "deny",
    index: "index.html",
    maxAge: config.production ? "1h" : 0,
    setHeaders: (res, file) =>
      headersFor(
        res,
        "/" + path.relative(frontend, file).split(path.sep).join("/"),
      ),
  }),
);
const pages = {
  "/about": "about.html",
  "/shop": "shop.html",
  "/identity": "identity.html",
  "/beyond": "beyond.html",
  "/stories": "stories.html",
  "/contact": "contact.html",
  "/privacy": "privacy.html",
  "/admin": "admin.html",
  "/operations": "operations.html",
};
for (const [route, file] of Object.entries(pages))
  app.get(route, (req, res) => res.sendFile(path.join(frontend, file)));
app.get(
  ["/printing.html", "/customPrinting", "/production.html", "/production"],
  (req, res) => res.redirect(301, "/about"),
);
app.use((req, res) =>
  res.status(404).sendFile(path.join(frontend, "404.html")),
);
app.use(errorHandler);

const server = app.listen(
  config.port,
  config.operationsDemo ? "127.0.0.1" : "0.0.0.0",
  () =>
    console.log(`B I S Nepal running on port ${config.port} (${config.mode})`),
);
const shutdown = () =>
  server.close(async () => {
    await mongoose.disconnect();
    process.exit(0);
  });
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
