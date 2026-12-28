import mongoose from "mongoose";
// A bounded single-business MVP: atomic compare-and-swap protects stock, orders and receipts.
const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    revision: { type: Number, required: true, min: 0 },
    state: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { versionKey: false, minimize: false, timestamps: true },
);
export const OperationsWorkspace = mongoose.model(
  "OperationsWorkspace",
  schema,
);
