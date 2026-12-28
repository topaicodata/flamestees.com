import { OperationsWorkspace } from "../models/operationsWorkspace.js";
import { emptyState } from "./engine.js";
const KEY = "bis-operations-v1";
const limit = (state) => {
  if (Buffer.byteLength(JSON.stringify(state), "utf8") > 7_000_000) {
    const e = new Error(
      "Workspace storage limit reached. Export and contact your administrator.",
    );
    e.status = 409;
    throw e;
  }
};
export function memoryRepository(initial = emptyState()) {
  let state = structuredClone(initial),
    revision = 0;
  return {
    async read() {
      return { state: structuredClone(state), revision };
    },
    async mutate(fn) {
      const next = structuredClone(state);
      const result = fn(next);
      limit(next);
      state = next;
      revision++;
      return structuredClone(result);
    },
  };
}
export function mongoRepository() {
  async function read() {
    let doc = await OperationsWorkspace.findById(KEY).lean();
    if (!doc) {
      await OperationsWorkspace.updateOne(
        { _id: KEY },
        { $setOnInsert: { revision: 0, state: emptyState() } },
        { upsert: true },
      ).catch((e) => {
        if (e.code !== 11000) throw e;
      });
      doc = await OperationsWorkspace.findById(KEY).lean();
    }
    if (!doc || doc.state?.schemaVersion !== 1)
      throw new Error("Unsupported operations workspace.");
    return { state: doc.state, revision: doc.revision };
  }
  return {
    read,
    async mutate(fn) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const { state, revision } = await read();
        const next = structuredClone(state);
        const result = fn(next);
        limit(next);
        const updated = await OperationsWorkspace.updateOne(
          { _id: KEY, revision },
          { $set: { state: next }, $inc: { revision: 1 } },
        );
        if (updated.modifiedCount === 1) return result;
      }
      const e = new Error("Concurrent update. Reload and try again.");
      e.status = 409;
      throw e;
    },
  };
}
