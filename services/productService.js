import { readFile } from "node:fs/promises";
import mongoose from "mongoose";
import { Product } from "../models/product.js";

export const catalogue = JSON.parse(
  await readFile(new URL("../data/product.json", import.meta.url), "utf8"),
);
let demoProducts = null,
  configuredMongo = false;
export function configureCatalogue(config) {
  demoProducts = config.operationsDemo ? structuredClone(catalogue) : null;
  configuredMongo = !!config.mongoUri;
}
function useDatabase() {
  if (mongoose.connection.readyState === 1) return true;
  if (configuredMongo || process.env.MONGO_URI?.trim())
    throw Object.assign(new Error("Catalogue temporarily unavailable."), {
      status: 503,
    });
  return false;
}
const fields =
  "id name category description price status images sizes colors featured imageNote -_id";
const adminFields = fields + " published revision";
const visible = (p) => p.published !== false;
const publicFields = (p) => ({
  id: p.id,
  name: p.name,
  category: p.category,
  description: p.description,
  price: p.price ?? null,
  status: p.status,
  images: p.images,
  sizes: p.sizes ?? [],
  colors: p.colors ?? [],
  featured: !!p.featured,
  imageNote: p.imageNote ?? "",
});
const adminFieldsFrom = (p) => ({
  ...publicFields(p),
  published: visible(p),
  revision: p.revision ?? 0,
});
const sort = (a, b) =>
  Number(b.featured) - Number(a.featured) || a.name.localeCompare(b.name);
export async function listProducts() {
  if (!useDatabase())
    return (demoProducts ?? catalogue)
      .filter(visible)
      .map(publicFields)
      .sort(sort);
  return (
    await Product.find({ published: { $ne: false } }, fields)
      .sort({ featured: -1, name: 1 })
      .lean()
  ).map(publicFields);
}
export async function getProduct(id) {
  if (!useDatabase()) {
    const p = (demoProducts ?? catalogue).find(
      (x) => x.id === id && visible(x),
    );
    return p ? publicFields(p) : null;
  }
  const p = await Product.findOne(
    { id, published: { $ne: false } },
    fields,
  ).lean();
  return p ? publicFields(p) : null;
}
export async function listAdminProducts() {
  if (!useDatabase()) {
    if (!demoProducts)
      throw Object.assign(
        new Error("CMS requires MongoDB or the local demo."),
        { status: 503 },
      );
    return demoProducts.map(adminFieldsFrom).sort(sort);
  }
  return (
    await Product.find({}, adminFields).sort({ featured: -1, name: 1 }).lean()
  ).map(adminFieldsFrom);
}
const conflict = (message) =>
  Object.assign(new Error(message), { status: 409 });
export async function createProduct(p) {
  if (!useDatabase()) {
    if (!demoProducts)
      throw Object.assign(new Error("CMS unavailable."), { status: 503 });
    if (demoProducts.some((x) => x.id === p.id))
      throw conflict("Product ID already exists.");
    if (demoProducts.length >= 500) throw conflict("Catalogue limit reached.");
    demoProducts.push({ ...p, revision: 0 });
    return adminFieldsFrom(demoProducts.at(-1));
  }
  await Product.init();
  if ((await Product.countDocuments()) >= 500)
    throw conflict("Catalogue limit reached.");
  try {
    return adminFieldsFrom(await Product.create({ ...p, revision: 0 }));
  } catch (e) {
    if (e.code === 11000) throw conflict("Product ID already exists.");
    throw e;
  }
}
export async function updateProduct(id, p, expected) {
  if (!useDatabase()) {
    if (!demoProducts)
      throw Object.assign(new Error("CMS unavailable."), { status: 503 });
    const index = demoProducts.findIndex((x) => x.id === id);
    if (index < 0)
      throw Object.assign(new Error("Product not found."), { status: 404 });
    if ((demoProducts[index].revision ?? 0) !== expected)
      throw conflict("Product changed. Refresh and try again.");
    demoProducts[index] = { ...p, id, revision: expected + 1 };
    return adminFieldsFrom(demoProducts[index]);
  }
  const query = {
    id,
    ...(expected === 0
      ? { $or: [{ revision: 0 }, { revision: { $exists: false } }] }
      : { revision: expected }),
  };
  const item = await Product.findOneAndUpdate(
    query,
    { $set: { ...p, id }, $inc: { revision: 1 } },
    { new: true, runValidators: true },
  ).lean();
  if (!item) {
    if (!(await Product.exists({ id })))
      throw Object.assign(new Error("Product not found."), { status: 404 });
    throw conflict("Product changed. Refresh and try again.");
  }
  return adminFieldsFrom(item);
}
export async function isPublishedImage(path) {
  if (!useDatabase())
    return (demoProducts ?? catalogue).some(
      (p) => visible(p) && p.images.includes(path),
    );
  return !!(await Product.exists({ published: { $ne: false }, images: path }));
}
export async function seedCatalogue() {
  const ops = catalogue.map((product) => ({
    updateOne: {
      filter: { id: product.id },
      update: { $setOnInsert: product },
      upsert: true,
    },
  }));
  return Product.bulkWrite(ops);
}
