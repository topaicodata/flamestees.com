// Shared configuration: development preview and explicitly approved live mode.
function validateOrigin(value, production) {
  const url = new URL(value);
  if (
    url.origin !== value ||
    !["http:", "https:"].includes(url.protocol) ||
    (production && url.protocol !== "https:")
  ) {
    throw new Error(
      "PUBLIC_ORIGIN must be an exact origin with no trailing slash.",
    );
  }
  return url.origin;
}

export function getConfig(env = process.env) {
  const production = env.NODE_ENV === "production";
  const mode = env.APP_MODE || "demo";
  if (!["demo", "live"].includes(mode))
    throw new Error("APP_MODE must be demo or live.");
  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid PORT.");
  const proxy = Number(env.TRUST_PROXY ?? (env.RENDER === "true" ? "1" : "0"));
  if (![0, 1].includes(proxy)) throw new Error("TRUST_PROXY must be 0 or 1.");
  const publicOrigin = validateOrigin(
    env.PUBLIC_ORIGIN?.trim() ||
      env.RENDER_EXTERNAL_URL?.trim() ||
      `http://localhost:${port}`,
    production,
  );
  const mongoUri = env.MONGO_URI?.trim() || "";
  const databaseName =
    mode === "live" ? "bis_nepal_production" : "bis_nepal_demo";
  if (
    mongoUri &&
    !/^mongodb(?:\+srv)?:\/\/[^/?#]+\/[^/?#]+(?:\?[^#]*)?$/.test(mongoUri)
  ) {
    throw new Error("MONGO_URI must include a valid MongoDB database name.");
  }
  if (mongoUri && mongoUri.split("?")[0].split("/").pop() !== databaseName) {
    throw new Error(`MONGO_URI must specify ${databaseName}.`);
  }
  const operationsDemo = env.OPERATIONS_DEMO === "1";
  if (
    operationsDemo &&
    (production ||
      mode !== "demo" ||
      mongoUri ||
      proxy !== 0 ||
      ![`http://localhost:${port}`, `http://127.0.0.1:${port}`].includes(
        publicOrigin,
      ))
  ) {
    throw new Error(
      "OPERATIONS_DEMO is localhost-only, non-production and cannot connect to MongoDB.",
    );
  }
  const adminKey = env.ADMIN_KEY?.trim() || "";
  const sessionSecret = env.SESSION_SECRET?.trim() || "";
  if (adminKey || sessionSecret) {
    if (
      adminKey.length < 32 ||
      adminKey.length > 256 ||
      !/^[a-f0-9]{64}$/i.test(sessionSecret) ||
      adminKey === sessionSecret
    ) {
      throw new Error(
        "Admin access requires a 32+ character ADMIN_KEY and independent 64-character hex SESSION_SECRET.",
      );
    }
    if (!mongoUri && !operationsDemo)
      throw new Error(
        "Admin access requires MONGO_URI or local OPERATIONS_DEMO.",
      );
  }
  const staffKey = env.STAFF_KEY?.trim() || "";
  if (
    staffKey &&
    (!adminKey ||
      staffKey.length < 32 ||
      staffKey.length > 256 ||
      staffKey === adminKey ||
      staffKey === sessionSecret)
  ) {
    throw new Error(
      "STAFF_KEY must be independent, 32-256 characters, with owner credentials configured.",
    );
  }
  if (operationsDemo && (!adminKey || !sessionSecret))
    throw new Error(
      "Local operations demo requires independent admin credentials.",
    );
  if (
    mode === "live" &&
    (!production || !mongoUri || !adminKey || !sessionSecret)
  ) {
    throw new Error(
      "Live mode requires NODE_ENV=production, database, admin credentials and HTTPS origin.",
    );
  }
  const trekUrl = env.HIMALAYATRAIL_URL?.trim() || "";
  if (trekUrl) {
    const url = new URL(trekUrl);
    if (url.protocol !== "https:" || url.username || url.password)
      throw new Error("HIMALAYATRAIL_URL must be a safe HTTPS URL.");
  }
  return {
    production,
    mode,
    port,
    proxy,
    publicOrigin,
    mongoUri,
    databaseName,
    adminKey,
    staffKey,
    sessionSecret,
    trekUrl,
    operationsDemo,
  };
}
