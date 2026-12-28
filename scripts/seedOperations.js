import "dotenv/config";
import mongoose from "mongoose";
import { getConfig } from "../app/productionConfig.js";
import { DBconnect } from "../app/db.js";
import { OperationsWorkspace } from "../models/operationsWorkspace.js";
import { makeDemoState } from "../operations/demoData.js";
const config = getConfig();
if (
  config.mode !== "demo" ||
  !config.mongoUri ||
  config.databaseName !== "bis_nepal_demo"
)
  throw new Error("Seeding is restricted to the isolated demo database.");
try {
  await DBconnect(config);
  const result = await OperationsWorkspace.updateOne(
    { _id: "bis-operations-v1" },
    { $setOnInsert: { revision: 0, state: makeDemoState() } },
    { upsert: true },
  );
  console.log(
    result.upsertedCount
      ? "Fictitious operations data inserted."
      : "Existing operations workspace retained; no data overwritten.",
  );
} finally {
  await mongoose.disconnect();
}
