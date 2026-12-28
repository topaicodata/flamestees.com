import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { StaffAccount } from "../models/staffAccount.js";
import { STAFF_ROLES } from "../operations/access.js";
const derive = promisify(scrypt);
const options = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const fail = (message, status = 400) => {
  const e = new Error(message);
  e.status = status;
  throw e;
};
const iso = () => new Date().toISOString();
const username = (v) =>
  typeof v === "string" &&
  /^[a-z0-9][a-z0-9._-]{2,39}$/.test(v.trim().toLowerCase())
    ? v.trim().toLowerCase()
    : null;
function fields(b) {
  const name = typeof b?.name === "string" ? b.name.trim() : "";
  if (!name || name.length > 100)
    fail("Enter a staff name (1–100 characters).");
  if (!STAFF_ROLES.includes(b.role)) fail("Select a valid staff role.");
  return { name, role: b.role };
}
function password(v) {
  if (typeof v !== "string" || v.length < 12 || v.length > 128 || !v.trim())
    fail("Use a password with 12–128 characters.");
  return v;
}
export async function hashPassword(value) {
  const salt = randomBytes(16);
  const key = await derive(password(value), salt, 64, options);
  return salt.toString("hex") + ":" + key.toString("hex");
}
// A dummy derivation reduces account-existence timing differences.
const dummy = "0".repeat(32) + ":" + "0".repeat(128);
export async function verifyPassword(value, stored = dummy) {
  if (typeof value !== "string" || value.length > 128 || !value.length)
    return false;
  const [salt, key] = stored.split(":");
  if (!/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(key))
    return false;
  const candidate = await derive(value, Buffer.from(salt, "hex"), 64, options);
  return timingSafeEqual(candidate, Buffer.from(key, "hex"));
}
const publicAccount = (a) => ({
  username: a._id,
  name: a.name,
  role: a.role,
  active: a.active,
  mustChange: a.mustChange,
  createdAt: a.createdAt,
  updatedAt: a.updatedAt,
  history: (a.history || []).map((e) => ({
    at: e.at,
    action: e.action,
    role: e.role,
    active: e.active,
  })),
});
const event = (action, a, at) => ({
  at,
  action,
  role: a.role,
  active: a.active,
});
export function memoryStaffRepository() {
  const entries = new Map();
  return {
    async get(id) {
      const a = entries.get(id);
      return a ? structuredClone(a) : null;
    },
    async list() {
      return [...entries.values()].map((a) => structuredClone(a));
    },
    async insert(a) {
      if (entries.has(a._id)) fail("Username already exists.", 409);
      entries.set(a._id, structuredClone(a));
    },
    async update(id, version, changes, entry) {
      const a = entries.get(id);
      if (!a || a.authVersion !== version) return false;
      entries.set(id, {
        ...a,
        ...changes,
        authVersion: version + 1,
        history: [...a.history, entry].slice(-100),
      });
      return true;
    },
  };
}
export function mongoStaffRepository() {
  return {
    async get(id) {
      return StaffAccount.findById(id).select("+passwordHash").lean();
    },
    async list() {
      return StaffAccount.find().sort({ _id: 1 }).limit(500).lean();
    },
    async insert(a) {
      try {
        await StaffAccount.create(a);
      } catch (e) {
        if (e.code === 11000) fail("Username already exists.", 409);
        throw e;
      }
    },
    async update(id, version, changes, entry) {
      const r = await StaffAccount.updateOne(
        { _id: id, authVersion: version },
        {
          $set: changes,
          $inc: { authVersion: 1 },
          $push: { history: { $each: [entry], $slice: -100 } },
        },
        { runValidators: true },
      );
      return r.modifiedCount === 1;
    },
  };
}
export function staffService(repo) {
  async function find(id) {
    const a = await repo.get(username(id));
    if (!a) fail("Staff account not found.", 404);
    return a;
  }
  async function change(a, changes, action) {
    const updatedAt = iso(),
      next = { ...a, ...changes, updatedAt };
    if (
      !(await repo.update(
        a._id,
        a.authVersion,
        { ...changes, updatedAt },
        event(action, next, updatedAt),
      ))
    )
      fail("Account changed. Refresh and try again.", 409);
    next.authVersion = a.authVersion + 1;
    next.history = [...(a.history || []), event(action, next, updatedAt)].slice(
      -100,
    );
    return next;
  }
  return {
    async list() {
      return (await repo.list())
        .map(publicAccount)
        .sort((a, b) => a.username.localeCompare(b.username));
    },
    async create(b) {
      const id = username(b?.username);
      if (!id || ["owner", "admin"].includes(id))
        fail(
          "Use a unique username of 3–40 letters, digits, dots, underscores or hyphens. Owner and admin are reserved.",
        );
      const f = fields(b);
      if ((await repo.list()).length >= 500)
        fail("Staff account limit reached.", 409);
      const at = iso(),
        a = {
          _id: id,
          ...f,
          active: true,
          mustChange: true,
          authVersion: 1,
          passwordHash: await hashPassword(b.password),
          createdAt: at,
          updatedAt: at,
        };
      a.history = [event("created", a, at)];
      await repo.insert(a);
      return publicAccount(a);
    },
    async update(id, b) {
      const a = await find(id),
        f = fields(b);
      if (typeof b.active !== "boolean") fail("Select active or inactive.");
      return publicAccount(
        await change(a, { ...f, active: b.active }, "updated"),
      );
    },
    async reset(id, b) {
      const a = await find(id);
      const h = await hashPassword(b?.password);
      if (await verifyPassword(b.password, a.passwordHash))
        fail("Choose a different temporary password.");
      return publicAccount(
        await change(
          a,
          { passwordHash: h, mustChange: true },
          "password-reset",
        ),
      );
    },
    async authenticate(id, value) {
      const key = username(id),
        a = key ? await repo.get(key) : null;
      const valid = await verifyPassword(value, a?.passwordHash || dummy);
      return a?.active && valid ? a : null;
    },
    async validate(id, version) {
      const key = username(id),
        a = key ? await repo.get(key) : null;
      return a?.active && a.authVersion === version ? a : null;
    },
    async changePassword(id, version, b) {
      const a = await find(id);
      if (!a.active || a.authVersion !== version)
        fail("Session expired. Sign in again.", 401);
      if (!(await verifyPassword(b?.currentPassword, a.passwordHash)))
        fail("Current password is incorrect.", 403);
      password(b?.newPassword);
      if (b.currentPassword === b.newPassword)
        fail("Choose a different password.");
      const h = await hashPassword(b.newPassword);
      return change(
        a,
        { passwordHash: h, mustChange: false },
        "password-changed",
      );
    },
  };
}
