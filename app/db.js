import mongoose from "mongoose";

// MongoDB is optional for a read-only demo; it is mandatory for inquiry storage.
export async function DBconnect(config) {
  if (!config.mongoUri) {
    console.log(
      config.operationsDemo
        ? "Local dummy-data operations demo; MongoDB not configured."
        : "Read-only preview: MONGO_URI not configured.",
    );
    return null;
  }
  await mongoose.connect(config.mongoUri, {
    dbName: config.databaseName,
    serverSelectionTimeoutMS: 10000,
  });
  console.log("MongoDB connected.");
  return mongoose.connection;
}
