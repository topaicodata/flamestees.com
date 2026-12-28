import {
  api,
  element,
  safeImage,
  categoryLabel,
  priceLabel,
  statusLabel,
} from "./api.js";

import { sitePromise } from "./site-content.js";

function card(product) {
  const article = element("article", "product-card");
  const path = "/product.html?id=" + encodeURIComponent(product.id);
  const imageLink = element("a", "product-image");
  imageLink.href = path;
  const img = element("img");
  img.src = safeImage(product.images?.[0]);
  img.alt = product.name;
  img.loading = "lazy";
  img.decoding = "async";
  imageLink.append(img);
  const info = element("div", "product-info");
  const heading = element("h3");
  const name = element("a", "", product.name);
  name.href = path;
  heading.append(name);
  const action = element(
    "a",
    "text-link",
    product.status === "concept" ? "View concept" : "View details",
  );
  action.href = path;
  info.append(
    element(
      "p",
      "category",
      categoryLabel[product.category] || product.category,
    ),
    heading,
    element(
      "span",
      "status-label",
      statusLabel[product.status] || "Confirm availability",
    ),
    element("p", "product-price", priceLabel(product)),
    action,
  );
  article.append(imageLink, info);
  return article;
}

const catalogueGrid = document.getElementById("catalogueGrid");
const featured = document.getElementById("featuredProducts");
const search = document.getElementById("productSearch");
const category = document.getElementById("categoryFilter");
const status = document.getElementById("statusFilter");
const resultCount = document.getElementById("resultCount");
let products = [];

function render() {
  if (!catalogueGrid) return;
  const term = search.value.trim().toLowerCase();
  const selected = products.filter(
    (product) =>
      (!category.value || product.category === category.value) &&
      (!status.value || product.status === status.value) &&
      (!term ||
        [
          product.name,
          product.description,
          categoryLabel[product.category] || product.category,
        ]
          .join(" ")
          .toLowerCase()
          .includes(term)),
  );
  catalogueGrid.replaceChildren(...selected.map(card));
  resultCount.textContent = `${selected.length} ${selected.length === 1 ? "item" : "items"}`;
  if (!selected.length)
    catalogueGrid.append(
      element("p", "muted", "No products match these filters."),
    );
}

if (catalogueGrid || featured) {
  try {
    const [result, site] = await Promise.all([
      api("/api/products"),
      sitePromise,
    ]);
    products = result.products;
    if (category && site) {
      category.replaceChildren();
      const all = element("option", "", "All activities");
      all.value = "";
      category.append(all);
      for (const c of site.categories) {
        const option = element("option", "", c.name);
        option.value = c.id;
        category.append(option);
      }
      // Existing catalogue categories are retained even if an older DB contains an unlisted category.
      for (const id of new Set(products.map((p) => p.category)))
        if (![...category.options].some((o) => o.value === id)) {
          const option = element("option", "", categoryLabel[id] || id);
          option.value = id;
          category.append(option);
        }
    }
    if (featured) {
      const selection = products.filter((p) => p.featured).slice(0, 4);
      featured.replaceChildren(...selection.map(card));
      if (!selection.length)
        featured.append(
          element(
            "p",
            "muted",
            "The catalogue is being prepared. Check back soon.",
          ),
        );
    }
    if (catalogueGrid) {
      const selected = new URLSearchParams(location.search).get("category");
      if ([...category.options].some((o) => o.value === selected))
        category.value = selected;
      [search, category, status].forEach((control) =>
        control.addEventListener(
          control === search ? "input" : "change",
          render,
        ),
      );
      document.getElementById("clearFilters").addEventListener("click", () => {
        search.value = "";
        category.value = "";
        status.value = "";
        render();
      });
      render();
    }
  } catch (error) {
    for (const target of [catalogueGrid, featured])
      if (target)
        target.replaceChildren(element("p", "status-error", error.message));
    if (resultCount) resultCount.textContent = "Catalogue unavailable.";
  }
}
