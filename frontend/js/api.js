// Same-origin API client. Never embed database credentials in frontend files.
export async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");
  const response = await fetch(path, {
    ...options,
    headers,
    credentials: "same-origin",
  });
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("Unexpected response from the server.");
  }
  if (!response.ok) {
    const error = new Error(data.error || "Unable to complete this request.");
    error.status = response.status;
    throw error;
  }
  return data;
}

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
export const statusLabel = {
  available: "Available",
  confirm: "Confirm availability",
  concept: "Collection concept",
  "sold-out": "Sold out",
};
export const categoryLabel = {
  trekking: "Trekking",
  riding: "Riding",
  fitness: "Fitness",
  tactical: "Tactical-inspired",
  everyday: "Everyday",
};
export function priceLabel(product) {
  return product.status === "available" && typeof product.price === "number"
    ? new Intl.NumberFormat("en-NP", {
        style: "currency",
        currency: "NPR",
        maximumFractionDigits: 2,
      }).format(product.price)
    : product.status === "concept"
      ? "Register your interest"
      : product.status === "sold-out"
        ? "Currently unavailable"
        : "Confirm price";
}
export function safeImage(url) {
  // Catalogue images are local paths. Reject external or malformed values.
  return typeof url === "string" &&
    ((/^\/images\/[a-z0-9/_.-]+$/i.test(url) && !url.includes("..")) ||
      /^\/api\/media\/[a-f0-9]{32}$/.test(url))
    ? url
    : "/images/identity.webp";
}
