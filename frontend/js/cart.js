// An inquiry bag, not a checkout. Persist only selections, never customer data.
import { element, safeImage } from "./api.js";

const STORAGE = "bis-inquiry-bag-v1";
const keyFor = (item) => `${item.productId}:${item.size}`;
function normalise(items) {
  if (!Array.isArray(items)) return [];
  const result = [];
  for (const item of items) {
    if (
      !item ||
      !/^[a-z0-9-]{1,80}$/.test(item.productId || "") ||
      typeof item.name !== "string" ||
      typeof item.size !== "string" ||
      item.size.length > 20 ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 20 ||
      result.some((existing) => keyFor(existing) === keyFor(item))
    )
      continue;
    result.push({
      productId: item.productId,
      name: item.name.slice(0, 120),
      size: item.size,
      quantity: item.quantity,
      image: safeImage(item.image),
    });
    if (result.length === 10) break;
  }
  return result;
}
let items = [];
try {
  items = normalise(JSON.parse(localStorage.getItem(STORAGE) || "[]"));
} catch {
  /* Browsing mode may disable storage. */
}
export const getBag = () => items.map((item) => ({ ...item }));
function saveBag() {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(items));
  } catch {
    /* In-memory bag remains usable. */
  }
  window.dispatchEvent(new CustomEvent("bis:bag-change"));
}
export function addToBag(product, size, quantity) {
  if (product.status === "sold-out")
    throw new Error("This product is currently unavailable.");
  if (product.sizes?.length && !product.sizes.includes(size))
    throw new Error("Choose a size.");
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20)
    throw new Error("Choose 1–20 items.");
  const item = {
    productId: product.id,
    name: product.name,
    size: size || "",
    quantity,
    image: safeImage(product.images?.[0]),
  };
  const existing = items.find((entry) => keyFor(entry) === keyFor(item));
  if (existing) {
    if (existing.quantity + quantity > 20)
      throw new Error("Maximum quantity per selection is 20.");
    existing.quantity += quantity;
  } else {
    if (items.length >= 10)
      throw new Error("Your bag can hold up to 10 selections.");
    items.push(item);
  }
  saveBag();
}
export function clearBag() {
  items = [];
  saveBag();
}
function setQuantity(index, amount) {
  if (!items[index]) return;
  if (amount < 1) items.splice(index, 1);
  else items[index].quantity = Math.min(20, amount);
  saveBag();
}
export function setupBag() {
  const dialog = document.getElementById("bagDialog");
  const trigger = document.getElementById("bagButton");
  const count = document.getElementById("bagCount");
  const list = document.getElementById("bagItems");
  if (!dialog || !trigger || !count || !list) return;
  function render() {
    count.textContent = String(
      items.reduce((total, item) => total + item.quantity, 0),
    );
    list.replaceChildren();
    if (!items.length) {
      list.append(
        element(
          "p",
          "muted",
          "Your inquiry bag is empty. Explore apparel to add a selection.",
        ),
      );
      return;
    }
    items.forEach((item, index) => {
      const entry = element("article", "bag-entry");
      const img = element("img");
      img.src = safeImage(item.image);
      img.alt = item.name;
      const content = element("div");
      content.append(
        element("h3", "", item.name),
        element(
          "p",
          "muted",
          item.size ? `Size: ${item.size}` : "Size to be confirmed",
        ),
      );
      const qty = element("div", "bag-qty");
      const minus = element("button", "", "−");
      minus.type = "button";
      minus.setAttribute("aria-label", "Decrease quantity");
      const plus = element("button", "", "+");
      plus.type = "button";
      plus.setAttribute("aria-label", "Increase quantity");
      plus.disabled = item.quantity >= 20;
      minus.addEventListener("click", () =>
        setQuantity(index, item.quantity - 1),
      );
      plus.addEventListener("click", () =>
        setQuantity(index, item.quantity + 1),
      );
      qty.append(minus, element("span", "", String(item.quantity)), plus);
      content.append(qty);
      const remove = element("button", "remove-button", "Remove");
      remove.type = "button";
      remove.addEventListener("click", () => setQuantity(index, 0));
      entry.append(img, content, remove);
      list.append(entry);
    });
  }
  trigger.addEventListener("click", () => {
    render();
    dialog.showModal();
  });
  document
    .getElementById("closeBag")
    ?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (
        event.clientX < r.left ||
        event.clientX > r.right ||
        event.clientY < r.top ||
        event.clientY > r.bottom
      )
        dialog.close();
    }
  });
  window.addEventListener("bis:bag-change", render);
  render();
}
