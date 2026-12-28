import {
  api,
  element,
  safeImage,
  categoryLabel,
  priceLabel,
  statusLabel,
} from "./api.js";
import { addToBag } from "./cart.js";
import { notify } from "./main.js";
import { sitePromise } from "./site-content.js";

const target = document.getElementById("productDetail");
const id = new URLSearchParams(location.search).get("id");
// Legacy links 001 and 002 are mapped to the migrated catalogue.
const legacyIds = {
  "001": "ladies-sports-jacket",
  "002": "summer-vest-and-shorts",
};
if (target) {
  try {
    if (!id) throw new Error("No product specified.");
    const [{ product }] = await Promise.all([
      api("/api/products/" + encodeURIComponent(legacyIds[id] || id)),
      sitePromise,
    ]);
    document.title = product.name + " | B I S Nepal";
    const layout = element("article", "product-detail");
    const gallery = element("div");
    const mainImage = element("img", "detail-main");
    mainImage.src = safeImage(product.images?.[0]);
    mainImage.alt = product.name;
    const thumbs = element("div", "thumb-strip");
    (product.images || []).forEach((image, index) => {
      const button = element(
        "button",
        "thumb" + (index === 0 ? " active" : ""),
      );
      button.type = "button";
      button.setAttribute("aria-label", `View image ${index + 1}`);
      button.setAttribute("aria-pressed", String(index === 0));
      const img = element("img");
      img.src = safeImage(image);
      img.alt = "";
      button.append(img);
      button.addEventListener("click", () => {
        mainImage.src = safeImage(image);
        thumbs.querySelectorAll("button").forEach((b) => {
          b.classList.toggle("active", b === button);
          b.setAttribute("aria-pressed", String(b === button));
        });
      });
      thumbs.append(button);
    });
    gallery.append(
      mainImage,
      thumbs,
      element("p", "small muted", product.imageNote || ""),
    );
    const details = element("div", "detail-copy");
    details.append(
      element(
        "p",
        "eyebrow olive",
        categoryLabel[product.category] || product.category,
      ),
      element("h1", "", product.name),
      element(
        "span",
        "status-label",
        statusLabel[product.status] || "Confirm availability",
      ),
      element("p", "product-price", priceLabel(product)),
      element("p", "", product.description),
    );
    if (product.colors?.length)
      details.append(
        element("p", "small", "Colours: " + product.colors.join(", ")),
      );
    const form = element("form");
    const sizeLabel = element("label", "", "Preferred size");
    sizeLabel.htmlFor = "size";
    const size = element("select");
    size.id = "size";
    size.required = Boolean(product.sizes?.length);
    const placeholder = element("option", "", "Choose size");
    placeholder.value = "";
    size.append(placeholder);
    (product.sizes || []).forEach((item) => {
      const option = element("option", "", item);
      option.value = item;
      size.append(option);
    });
    if (!product.sizes?.length) {
      size.hidden = true;
      sizeLabel.hidden = true;
    }
    const qtyLabel = element("label", "", "Quantity");
    qtyLabel.htmlFor = "quantity";
    const qty = element("input");
    qty.id = "quantity";
    qty.type = "number";
    qty.min = "1";
    qty.max = "20";
    qty.value = "1";
    qty.required = true;
    const add = element(
      "button",
      "button dark",
      product.status === "concept"
        ? "Add interest to bag"
        : "Add to inquiry bag",
    );
    add.type = "submit";
    add.disabled = product.status === "sold-out";
    const status = element("p", "small");
    status.setAttribute("role", "status");
    form.append(sizeLabel, size, qtyLabel, qty, add, status);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      try {
        addToBag(product, size.value, Number(qty.value));
        status.className = "small status-success";
        status.textContent = "Added to your inquiry bag.";
        notify("Added to inquiry bag");
      } catch (error) {
        status.className = "small status-error";
        status.textContent = error.message;
      }
    });
    details.append(
      form,
      element(
        "p",
        "muted small",
        "No payment or order is made. Current product details, sizes, availability and prices must be confirmed.",
      ),
    );
    layout.append(gallery, details);
    target.replaceChildren(layout);
  } catch (error) {
    target.replaceChildren(
      element("h1", "", "Product unavailable"),
      element("p", "status-error", error.message),
    );
  }
}
