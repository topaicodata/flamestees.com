import mongoose from "mongoose";

const itemSchema = new mongoose.Schema(
  {
    productId: { type: String, required: true },
    name: { type: String, required: true },
    size: { type: String, default: "" },
    quantity: { type: Number, required: true, min: 1, max: 20 },
  },
  { _id: false },
);

const inquirySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, maxlength: 100 },
    email: { type: String, required: true, maxlength: 254, lowercase: true },
    phone: { type: String, default: "", maxlength: 40 },
    topic: {
      type: String,
      enum: ["clothing", "travel", "photography", "partnership", "general"],
      required: true,
    },
    message: { type: String, required: true, maxlength: 1500 },
    items: { type: [itemSchema], default: [] },
    consent: { type: Boolean, required: true },
    status: {
      type: String,
      enum: ["new", "contacted", "closed"],
      default: "new",
    },
  },
  { timestamps: true },
);

inquirySchema.index({ createdAt: -1 });
export const Inquiry = mongoose.model("Inquiry", inquirySchema);
