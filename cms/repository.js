import { CmsSite, CmsMedia } from "../models/cms.js";
import { defaultState, withPageImageDefaults } from "./defaults.js";
const KEY = "bis-cms-v1";
export const MEDIA_LIMIT = 80;
const conflict = () =>
  Object.assign(
    new Error(
      "This content changed in another session. Refresh and try again.",
    ),
    { status: 409 },
  );
const full = () =>
  Object.assign(
    new Error(
      "Media library is full (80 uploaded images). Contact your administrator.",
    ),
    { status: 409 },
  );
const bounded = (state) => {
  if (Buffer.byteLength(JSON.stringify(state), "utf8") > 600_000)
    throw Object.assign(new Error("Website content limit reached."), {
      status: 409,
    });
};
const meta = ({ _id, name, mime, size, width, height, createdAt }) => ({
  id: _id,
  name,
  mime,
  size,
  width,
  height,
  createdAt,
  path: "/api/media/" + _id,
});
export function memoryCmsRepository() {
  let state = defaultState(),
    revision = 0;
  const assets = new Map();
  return {
    async read() {
      return { state: structuredClone(state), revision };
    },
    async mutate(expected, fn) {
      if (expected !== revision) throw conflict();
      const next = structuredClone(state);
      const result = fn(next);
      bounded(next);
      state = next;
      revision++;
      return { result, revision };
    },
    async listMedia() {
      return [...assets.values()].map(meta).reverse();
    },
    async getMedia(id) {
      return assets.get(id) || null;
    },
    async addMedia(asset) {
      if (assets.size >= MEDIA_LIMIT) throw full();
      const item = { ...asset, createdAt: new Date() };
      assets.set(item._id, item);
      return meta(item);
    },
  };
}
export function mongoCmsRepository() {
  return {
    async read() {
      const doc = await CmsSite.findById(KEY).lean();
      return doc
        ? { state: withPageImageDefaults(doc.state), revision: doc.revision }
        : { state: defaultState(), revision: 0 };
    },
    async mutate(expected, fn) {
      const { state, revision } = await this.read();
      if (expected !== revision) throw conflict();
      const next = structuredClone(state);
      const result = fn(next);
      bounded(next);
      const update = { $set: { state: next }, $inc: { revision: 1 } };
      try {
        const r = await CmsSite.updateOne(
          { _id: KEY, revision: expected },
          update,
          { upsert: expected === 0 },
        );
        if (r.modifiedCount !== 1 && r.upsertedCount !== 1) throw conflict();
      } catch (e) {
        if (e.code === 11000) throw conflict();
        throw e;
      }
      return { result, revision: revision + 1 };
    },
    async listMedia() {
      return (
        await CmsMedia.find({}, "-data").sort({ createdAt: -1 }).lean()
      ).map(meta);
    },
    async getMedia(id) {
      return CmsMedia.findById(id).select("+data").exec();
    },
    async addMedia(asset) {
      // A unique indexed numbered slot guarantees a bounded media count without deletes or orphan counters.
      await CmsMedia.init();
      const used = new Set(
        (await CmsMedia.find({}, "slot -_id").lean()).map((a) => a.slot),
      );
      for (let slot = 1; slot <= MEDIA_LIMIT; slot++)
        if (!used.has(slot)) {
          try {
            return meta(await CmsMedia.create({ ...asset, slot }));
          } catch (e) {
            if (e.code !== 11000) throw e;
          }
        }
      throw full();
    },
  };
}
