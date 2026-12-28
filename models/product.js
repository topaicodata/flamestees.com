import mongoose from "mongoose";

const productSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      unique: true,
      match: /^[a-z0-9-]{1,80}$/,
    },
    name: { type: String, required: true, trim: true },
    category: { type: String, match: /^[a-z0-9-]{1,50}$/, required: true },
    description: { type: String, required: true },
    price: { type: Number, min: 0, default: null },
    status: {
      type: String,
      enum: ["confirm", "concept", "available", "sold-out"],
      default: "confirm",
    },
    images: { type: [String], required: true },
    sizes: { type: [String], default: [] },
    colors: { type: [String], default: [] },
    published: { type: Boolean, default: true },
    revision: { type: Number, default: 0, min: 0 },
    featured: { type: Boolean, default: false },
    imageNote: { type: String, default: "" },
  },
  { timestamps: true },
);

export const Product = mongoose.model("Product", productSchema);
