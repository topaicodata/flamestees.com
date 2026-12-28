import mongoose from "mongoose";
// An immutable, normalized username is the unique account key. Never reuse retired usernames.
const eventSchema = new mongoose.Schema(
  { at: String, action: String, role: String, active: Boolean },
  { _id: false },
);
const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    name: { type: String, required: true },
    role: {
      type: String,
      enum: ["sales", "production", "inventory", "finance"],
      required: true,
    },
    active: { type: Boolean, required: true },
    passwordHash: { type: String, required: true, select: false },
    mustChange: { type: Boolean, required: true },
    authVersion: { type: Number, required: true },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
    history: { type: [eventSchema], default: [] },
  },
  { versionKey: false, strict: "throw" },
);
export const StaffAccount = mongoose.model("StaffAccount", schema);
