import mongoose from "mongoose";
// A bounded single-site document. Revision checks prevent silently overwriting another edit.
export const CmsSite = mongoose.model(
  "CmsSite",
  new mongoose.Schema(
    {
      _id: { type: String, required: true },
      revision: { type: Number, required: true, min: 0 },
      state: { type: mongoose.Schema.Types.Mixed, required: true },
    },
    { versionKey: false, minimize: false, timestamps: true },
  ),
);
// Images are stored separately so they fit comfortably below MongoDB's document limit.
// The unique slot limits the total uploaded assets even with concurrent requests.
export const CmsMedia = mongoose.model(
  "CmsMedia",
  new mongoose.Schema(
    {
      _id: { type: String, required: true },
      slot: { type: Number, required: true, unique: true, min: 1, max: 80 },
      mime: {
        type: String,
        enum: ["image/jpeg", "image/png", "image/webp"],
        required: true,
      },
      name: { type: String, required: true },
      size: { type: Number, required: true },
      width: { type: Number, required: true },
      height: { type: Number, required: true },
      data: { type: Buffer, required: true, select: false },
    },
    { versionKey: false, timestamps: true },
  ),
);
