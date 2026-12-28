import { getProduct } from "../services/productService.js";

const topics = new Set([
  "clothing",
  "travel",
  "photography",
  "partnership",
  "general",
]);
const safeString = (value, max) =>
  typeof value === "string" ? value.trim().slice(0, max + 1) : "";
export function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

export async function validateInquiry(body) {
  const name = safeString(body?.name, 100);
  const email = safeString(body?.email, 254).toLowerCase();
  const phone = safeString(body?.phone, 40);
  const message = safeString(body?.message, 1500);
  const topic = body?.topic;
  if (!name || name.length > 100)
    throw badRequest("Enter a name (maximum 100 characters).");
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw badRequest("Enter a valid email.");
  if (phone.length > 40 || (phone && !/^[\d+() .-]+$/.test(phone)))
    throw badRequest("Enter a valid phone number or leave it blank.");
  if (!topics.has(topic)) throw badRequest("Choose an inquiry topic.");
  if (!message || message.length > 1500)
    throw badRequest("Enter a message (maximum 1500 characters).");
  if (body?.consent !== true)
    throw badRequest("Consent is required to submit an inquiry.");
  if (body?.website) throw badRequest("Unable to accept the submission.");
  const input = body?.items ?? [];
  if (!Array.isArray(input) || input.length > 10)
    throw badRequest("A maximum of 10 product selections is allowed.");
  const items = [];
  for (const item of input) {
    const id = safeString(item?.productId, 80);
    const size = safeString(item?.size, 20);
    if (
      !/^[a-z0-9-]{1,80}$/.test(id) ||
      !Number.isInteger(item?.quantity) ||
      item.quantity < 1 ||
      item.quantity > 20
    ) {
      throw badRequest("Invalid product selection.");
    }
    const product = await getProduct(id);
    if (!product || product.status === "sold-out")
      throw badRequest("One selected item is no longer eligible for inquiry.");
    if (product.sizes.length ? !product.sizes.includes(size) : size !== "")
      throw badRequest("Choose a valid size.");
    if (
      items.some(
        (existing) => existing.productId === id && existing.size === size,
      )
    )
      throw badRequest("Duplicate product selection.");
    items.push({
      productId: id,
      name: product.name,
      size,
      quantity: item.quantity,
    });
  }
  return { name, email, phone, topic, message, items, consent: true };
}
