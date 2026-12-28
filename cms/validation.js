import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_SITE, PAGE_IMAGE_SLOTS } from "./defaults.js";
const base = fileURLToPath(new URL("../frontend/images/", import.meta.url));
const paths = (await readdir(base, { recursive: true, withFileTypes: true }))
  .filter((f) => f.isFile() && /\.(?:jpe?g|png|webp)$/i.test(f.name))
  .map(
    (f) =>
      "/images/" +
      path
        .relative(base, path.join(f.parentPath ?? f.path, f.name))
        .split(path.sep)
        .join("/"),
  )
  .filter((p) => /^\/images\/[a-z0-9/_.-]+$/i.test(p) && !p.includes(".."))
  .sort();
const allowedStatic = new Set(paths);
export const staticImages = paths;
export const mediaId = /^[a-f0-9]{32}$/;
export const mediaPath = /^\/api\/media\/([a-f0-9]{32})$/;
export const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
export function text(v, label, max, { optional = false } = {}) {
  if (typeof v !== "string") fail("Enter " + label + ".");
  const s = v.trim();
  if (
    (!optional && !s) ||
    s.length > max ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s)
  )
    fail("Invalid " + label + " (maximum " + max + " characters).");
  return s;
}
export function id(v, label, max = 80) {
  const s = text(v, label, max);
  if (!slug.test(s))
    fail("Use lowercase letters, numbers and hyphens for " + label + ".");
  return s;
}
export function revision(v) {
  if (!Number.isSafeInteger(v) || v < 0)
    fail("Refresh the record before editing.");
  return v;
}
function bool(v, label) {
  if (typeof v !== "boolean") fail("Invalid " + label + ".");
  return v;
}
function strings(v, label, max = 20) {
  if (!Array.isArray(v) || v.length > max) fail("Too many " + label + ".");
  const a = v.map((x) => text(x, label, 20));
  if (new Set(a.map((x) => x.toLowerCase())).size !== a.length)
    fail("Duplicate " + label + ".");
  return a;
}
export async function image(v, repo) {
  if (typeof v !== "string") fail("Select a website image.");
  if (allowedStatic.has(v)) return v;
  const match = v.match(mediaPath);
  if (match && (await repo.getMedia(match[1]))) return v;
  fail("Select an existing website image or uploaded media item.");
}
export async function validateProduct(
  body,
  categories,
  repo,
  existingId = null,
) {
  const b = body ?? {};
  const category = id(b.category, "category", 50);
  if (!categories.some((c) => c.id === category))
    fail("Choose an existing category.");
  if (!["available", "confirm", "concept", "sold-out"].includes(b.status))
    fail("Choose an availability status.");
  let price = null;
  if (b.price !== null) {
    if (
      typeof b.price !== "number" ||
      !Number.isFinite(b.price) ||
      b.price < 0 ||
      b.price > 1_000_000 ||
      Math.abs(b.price * 100 - Math.round(b.price * 100)) > 1e-6
    )
      fail("Enter a valid NPR price (up to two decimal places).");
    price = b.price;
  }
  if (b.status === "available" && price === null)
    fail("Available products require a price.");
  if (
    !Array.isArray(b.images) ||
    b.images.length < 1 ||
    b.images.length > 6 ||
    new Set(b.images).size !== b.images.length
  )
    fail("Choose 1–6 different images.");
  return {
    id: existingId ?? id(b.id, "product ID"),
    name: text(b.name, "product name", 120),
    category,
    description: text(b.description, "description", 2500),
    price,
    status: b.status,
    images: await Promise.all(b.images.map((v) => image(v, repo))),
    sizes: strings(b.sizes, "sizes"),
    colors: strings(b.colors, "colours"),
    featured: bool(b.featured, "featured"),
    published: bool(b.published, "publication status"),
    imageNote: text(b.imageNote, "image note", 250, { optional: true }),
  };
}
export function validateCategory(b) {
  return {
    id: id(b.id, "category ID", 50),
    name: text(b.name, "category name", 60),
  };
}
export async function validateHome(b, repo) {
  const h = {};
  for (const [k, max] of Object.entries({
    eyebrow: 100,
    title: 100,
    description: 350,
    imageAlt: 180,
    featureTitle: 100,
    featureText: 350,
    featureAlt: 180,
    closingTitle: 100,
    closingText: 350,
  }))
    h[k] = text(b?.[k], k, max);
  h.image = await image(b?.image, repo);
  h.featureImage = await image(b?.featureImage, repo);
  return h;
}
export async function validatePage(key, b, repo) {
  if (!Object.hasOwn(DEFAULT_SITE.pages, key))
    fail("Unknown website page.", 404);
  const p = {
    title: text(b?.title, "heading", 120),
    description: text(b?.description, "introduction", 600),
  };
  if (DEFAULT_SITE.pages[key].image) {
    p.image = await image(b?.image, repo);
    p.imageAlt = text(b?.imageAlt, "image description", 180);
  }
  const slots = PAGE_IMAGE_SLOTS[key] ?? [];
  const input = b?.images;
  if (
    input !== undefined &&
    (!input || typeof input !== "object" || Array.isArray(input))
  )
    fail("Invalid page images.");
  if (
    input &&
    Object.keys(input).some((k) => !slots.some((slot) => slot.key === k))
  )
    fail("Unknown page image location.");
  // Older editors may omit the new object. Preserve existing image choices rather
  // than reverting them; the route's optimistic revision still detects conflicts.
  const { state } = await repo.read(),
    previous = state.site.pages[key]?.images ?? {};
  p.images = {};
  for (const slot of slots) {
    if (!input || !Object.hasOwn(input, slot.key)) {
      p.images[slot.key] = previous[slot.key] ?? {
        image: slot.image,
        imageAlt: slot.imageAlt,
      };
      continue;
    }
    const v = input[slot.key];
    if (!v || typeof v !== "object" || Array.isArray(v))
      fail("Invalid " + slot.label + ".");
    if (slot.optional && v.image === "") {
      p.images[slot.key] = { image: "", imageAlt: "" };
      continue;
    }
    p.images[slot.key] = {
      image: await image(v.image, repo),
      imageAlt: text(v.imageAlt, slot.label + " description", 180),
    };
  }
  return p;
}
function social(v, host) {
  const s = text(v, "social link", 220, { optional: true });
  if (!s) return "";
  let u;
  try {
    u = new URL(s);
  } catch {
    fail("Enter a valid HTTPS social link.");
  }
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    u.port ||
    !(
      u.hostname === host ||
      u.hostname === "www." + host ||
      u.hostname === "m." + host
    )
  )
    fail("Use the official " + host + " HTTPS link.");
  return u.href;
}
export function validateSettings(b) {
  const email = text(b?.email, "contact email", 150, { optional: true });
  if (email && !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email))
    fail("Enter a valid contact email.");
  const phone = text(b?.phone, "contact phone", 40, { optional: true });
  if (phone && !/^[\d+() .-]+$/.test(phone))
    fail("Enter a valid public phone.");
  return {
    displayName: text(b?.displayName, "display name", 80),
    footerTagline: text(b?.footerTagline, "footer tagline", 120),
    email,
    phone,
    instagram: social(b?.instagram, "instagram.com"),
    facebook: social(b?.facebook, "facebook.com"),
    tiktok: social(b?.tiktok, "tiktok.com"),
    homeTitle: text(b?.homeTitle, "homepage title", 100),
    homeDescription: text(b?.homeDescription, "homepage description", 180),
  };
}
export function validatePromotion(b) {
  const enabled = bool(b?.enabled, "promotion state"),
    message = text(b?.text, "promotion text", 180, { optional: !enabled });
  if (
    ![
      "/shop.html",
      "/contact.html",
      "/beyond.html",
      "/stories.html",
      "/identity.html",
      "/about.html",
    ].includes(b?.link)
  )
    fail("Select a website destination.");
  return {
    enabled,
    text: message,
    link: b.link,
    label: text(b?.label, "button label", 40),
  };
}
export async function validateStory(b, repo, existingId = null) {
  return {
    id: existingId ?? id(b?.id, "story ID"),
    title: text(b?.title, "story title", 120),
    excerpt: text(b?.excerpt, "story summary", 250),
    body: text(b?.body, "story content", 6000),
    image: await image(b?.image, repo),
    imageAlt: text(b?.imageAlt, "image description", 180),
    published: bool(b?.published, "publication status"),
  };
}
export function publicSite(state) {
  const { homepage, pages, settings, promotion, stories } = state.site;
  return {
    homepage,
    pages,
    settings,
    promotion: promotion.enabled ? promotion : null,
    stories: stories.filter((s) => s.published).map(({ published, ...s }) => s),
    categories: state.categories,
  };
}
export function siteReferences(state, path) {
  const { homepage, pages, stories } = state.site;
  const pageImages = Object.entries(PAGE_IMAGE_SLOTS).flatMap(([key, slots]) =>
    slots.map((slot) => pages[key]?.images?.[slot.key]?.image),
  );
  return [
    homepage.image,
    homepage.featureImage,
    ...Object.values(pages).map((p) => p.image),
    ...pageImages,
    ...stories.filter((s) => s.published).map((s) => s.image),
  ].includes(path);
}
