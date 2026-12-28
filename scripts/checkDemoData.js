import "dotenv/config";
import mongoose from "mongoose";

import { getConfig } from "../app/productionConfig.js";
import { DBconnect } from "../app/db.js";

async function checkDemoData() {
  try {
    const config = getConfig();

    if (
      config.mode !== "demo" ||
      config.operationsDemo ||
      !config.mongoUri ||
      config.databaseName !== "bis_nepal_demo"
    ) {
      throw new Error("An isolated MongoDB demo is required.");
    }

    await DBconnect(config);

    const db = mongoose.connection.db;

    const products = await db.collection("products").countDocuments();

    const inquiries = await db.collection("inquiries").countDocuments();

    const workspace = await db
      .collection("operationsworkspaces")
      .findOne({ _id: "bis-operations-v1" });

    if (!workspace) {
      throw new Error("Operations workspace is not initialized.");
    }

    const state = workspace.state;

    console.table({
      Database: db.databaseName,
      Revision: workspace.revision,
      Products: products,
      Inquiries: inquiries,
      Customers: state.customers.length,
      OperationalProducts: state.products.length,
      Orders: state.orders.length,
      ProductionJobs: state.jobs.length,
      Suppliers: state.suppliers.length,
      InventoryRecords: state.stock.length,
      Payments: state.payments.length,
      Expenses: state.expenses.length,
    });

    console.log("Database verification completed.");
  } catch (error) {
    console.error("Verification failed:", error.name);

    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

checkDemoData();
