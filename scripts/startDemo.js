import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
const port = Number(process.env.DEMO_PORT || 3000);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error("Invalid DEMO_PORT (1024–65535).");
const adminKey = randomBytes(20).toString("hex"),
  staffKey = randomBytes(20).toString("hex");
console.log("\nLOCAL DUMMY-DATA DEMO (changes disappear on restart)");
console.log("Open http://127.0.0.1:" + port + "/operations");
console.log("Disposable demo owner key: " + adminKey);
console.log("Disposable demo production key: " + staffKey + "\n");
const child = spawn(process.execPath, ["app.js"], {
  stdio: "inherit",
  env: {
    ...process.env,
    NODE_ENV: "development",
    APP_MODE: "demo",
    PORT: String(port),
    PUBLIC_ORIGIN: "http://localhost:" + port,
    TRUST_PROXY: "0",
    MONGO_URI: "",
    ADMIN_KEY: adminKey,
    STAFF_KEY: staffKey,
    SESSION_SECRET: randomBytes(32).toString("hex"),
    OPERATIONS_DEMO: "1",
    HIMALAYATRAIL_URL: "",
  },
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => child.kill(signal));
child.on("exit", (code) => (process.exitCode = code ?? 0));
