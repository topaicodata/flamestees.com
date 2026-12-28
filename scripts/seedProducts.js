import "dotenv/config";
import mongoose from "mongoose";
import { getConfig } from "../app/productionConfig.js";
import { DBconnect } from "../app/db.js";
import { seedCatalogue } from "../services/productService.js";

try {
  const config = getConfig();
  if (!config.mongoUri)
    throw new Error("MONGO_URI is required to seed products.");
  await DBconnect(config);
  const result = await seedCatalogue();
  console.log(
    `Inserted ${result.upsertedCount} missing products; existing products unchanged.`,
  );
} catch (error) {
  console.error("Seed failed:", error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
