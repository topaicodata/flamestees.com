import {
  api,
  element as n,
  safeImage,
  statusLabel,
  priceLabel,
} from "./api.js";
const $ = (id) => document.getElementById(id);
const login = $("adminLogin"),
  gate = $("adminGate"),
  application = $("adminContent"),
  nav = $("cmsNav"),
  content = $("cmsContent"),
  dialog = $("cmsEditor"),
  form = $("cmsEditorForm"),
  fields = $("cmsFields");
let session = null,
  data = null,
  current = "Dashboard",
  saveHandler = null,
  busy = false,
  requestSerial = 0,
  inquiryPage = 1,
  inquiryFilter = "",
  inquiries = null;
const owner = () => session?.role === "owner";
const paths = {
  Dashboard: "Website overview and editorial workflow.",
  Inquiries: "Review website inquiries and prepare clothing quotations.",
  Products: "Manage public catalogue products and manual availability.",
  Categories: "Create and rename catalogue categories.",
  Media: "Reuse original assets or upload website photographs.",
  "Website Content":
    "Edit approved sections while keeping the existing layout.",
  Stories: "Publish or draft articles and photo stories.",
  Promotions: "Publish a simple homepage announcement.",
  Settings: "Public business identity, contact links and homepage metadata.",
};
const route = "/api/admin/cms";
const msg = (text, error = false) => {
  $("cmsStatus").textContent = text;
  $("cmsStatus").className = error ? "error" : "";
};
const loginMsg = (text, error = false) => {
  $("adminStatus").textContent = text;
  $("adminStatus").className = error ? "error" : "";
};
const headers = () => ({ "x-csrf-token": session.csrf });
const write = (url, method, body) =>
  api(route + url, { method, headers: headers(), body: JSON.stringify(body) });
const refreshData = async () => {
  data = await api(route);
  $("cmsMode").hidden = !data.temporary;
  $("cmsMode").textContent =
    "LOCAL DEMO · Changes are temporary and reset when the server stops. Website inquiry submissions are disabled.";
};
const btn = (label, fn, cls = "") => {
  const b = n("button", cls, label);
  b.type = "button";
  b.addEventListener("click", fn);
  return b;
};
const a = (label, href, cls = "") => {
  const x = n("a", cls, label);
  x.href = href;
  return x;
};
const note = (t) => n("p", "cms-form-note", t);
const panel = (title, actions = []) => {
  const p = n("section", "panel"),
    h = n("div", "cms-top");
  h.append(n("h2", "", title));
  if (actions.length) {
    const row = n("div", "cms-quick");
    row.append(...actions);
    h.append(row);
  }
  p.append(h);
  content.append(p);
  return p;
};
const badge = (published) =>
  n(
    "span",
    "cms-pill" + (published ? "" : " draft"),
    published ? "Published" : "Draft",
  );
const previewPath = (path) =>
  /^\/api\/media\/[a-f0-9]{32}$/.test(path)
    ? path.replace("/api/media/", "/api/admin/cms/media/")
    : safeImage(path);
const img = (path, alt = "") => {
  const i = n("img");
  i.src = previewPath(path);
  i.alt = alt;
  i.loading = "lazy";
  return i;
};
const fmt = (x) =>
  new Intl.NumberFormat("en-NP", {
    style: "currency",
    currency: "NPR",
    maximumFractionDigits: 2,
  }).format(x);
const categoryName = (id) =>
  data?.state.categories.find((c) => c.id === id)?.name || id;
const labels = () => (owner() ? Object.keys(paths) : ["Inquiries"]);
function buildNav() {
  nav.replaceChildren(
    ...labels().map((label) => {
      const b = btn(label, () => navigate(label));
      b.classList.toggle("active", label === current);
      b.setAttribute("aria-current", label === current ? "page" : "false");
      return b;
    }),
  );
}
function fail(error) {
  if (error.status === 401) {
    signedOut("Session expired. Sign in again.");
    return;
  }
  if (error.status === 403) {
    checkSession().catch(() => signedOut("Sign in again."));
  }
  msg(error.message, true);
}
function signedOut(message = "Sign in to manage your website.") {
  session = null;
  data = null;
  inquiries = null;
  requestSerial++;
  application.hidden = true;
  gate.hidden = false;
  content.replaceChildren();
  login.reset();
  if (dialog.open) dialog.close();
  loginMsg(message);
}
async function signedIn(s) {
  if (s.mustChangePassword || !["owner", "sales"].includes(s.role)) {
    location.replace("/operations");
    return;
  }
  session = s;
  gate.hidden = true;
  application.hidden = false;
  $("cmsRole").textContent = s.role === "owner" ? "Owner" : "Sales";
  current = owner() ? "Dashboard" : "Inquiries";
  if (owner()) await refreshData();
  else $("cmsMode").hidden = true;
  await navigate(current);
}
async function checkSession() {
  const s = await api("/api/admin/session");
  if (s.authenticated) await signedIn(s);
  else signedOut();
}
login.addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = login.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const s = await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ key: login.elements.key.value }),
    });
    login.reset();
    await signedIn(s);
  } catch (error) {
    if (session) msg(error.message, true);
    else loginMsg(error.message, true);
    login.elements.key.value = "";
  } finally {
    button.disabled = false;
  }
});
$("adminLogout").addEventListener("click", async () => {
  try {
    await api("/api/admin/logout", {
      method: "POST",
      headers: headers(),
      body: "{}",
    });
    signedOut("Signed out.");
  } catch (e) {
    fail(e);
  }
});
$("adminRefresh").addEventListener("click", async () => {
  try {
    if (owner()) await refreshData();
    await navigate(current);
    msg("Refreshed.");
  } catch (e) {
    fail(e);
  }
});
async function navigate(label) {
  if (!labels().includes(label)) return;
  const serial = ++requestSerial;
  current = label;
  buildNav();
  $("cmsTitle").textContent = label;
  $("cmsSubtitle").textContent = paths[label];
  msg("");
  content.replaceChildren();
  try {
    if (label === "Inquiries") {
      await renderInquiries(serial);
      return;
    }
    if (!data) {
      content.append(
        note("Website content unavailable. Refresh to try again."),
      );
      return;
    }
    if (label === "Dashboard") {
      await dashboard(serial);
      return;
    }
    ({
      Products: products,
      Categories: categories,
      Media: media,
      "Website Content": website,
      Stories: stories,
      Promotions: promotion,
      Settings: settings,
    })[label]();
  } catch (e) {
    if (serial === requestSerial) fail(e);
  }
}
function field(label, key, value = "", options = {}) {
  const wrap = n("label", options.full ? "full" : "");
  wrap.append(document.createTextNode(label));
  let el;
  if (options.type === "textarea") {
    el = n("textarea");
    el.rows = options.rows || 4;
    el.value = value ?? "";
  } else if (options.choices) {
    el = n("select");
    for (const [value, label] of options.choices) {
      const o = n("option", "", label);
      o.value = value;
      el.append(o);
    }
    el.value = value ?? "";
  } else {
    el = n("input");
    el.type = options.type || "text";
    if (options.type === "checkbox") {
      wrap.className = "cms-check " + (options.full ? "full" : "");
      el.checked = !!value;
      wrap.replaceChildren(el, document.createTextNode(label));
    } else el.value = value ?? "";
  }
  el.name = key;
  el.required = options.required !== false && options.type !== "checkbox";
  if (options.max) el.maxLength = options.max;
  if (options.disabled) el.disabled = true;
  if (options.min !== undefined) el.min = options.min;
  if (options.maxValue !== undefined) el.max = options.maxValue;
  if (options.step) el.step = options.step;
  if (options.type !== "checkbox") wrap.append(el);
  if (options.help) wrap.append(n("span", "cms-muted", options.help));
  return wrap;
}
function imageField(label, key, value = "", optional = false) {
  const wrap = n("label", "cms-imagefield full");
  wrap.append(document.createTextNode(label));
  const select = n("select");
  select.name = key;
  select.required = !optional;
  const first = n("option", "", optional ? "None" : "Select an image");
  first.value = "";
  select.append(first);
  const entries = [
    ...(data.media || []).map((m) => [m.path, "Uploaded · " + m.name]),
    ...(data.staticImages || []).map((p) => [p, p.replace("/images/", "")]),
  ];
  if (value && !entries.some(([p]) => p === value))
    entries.unshift([value, "Current image (verify path)"]);
  for (const [path, name] of entries) {
    const o = n("option", "", name);
    o.value = path;
    select.append(o);
  }
  select.value = value;
  const i = img(value);
  i.hidden = !value;
  select.addEventListener("change", () => {
    i.hidden = !select.value;
    if (select.value) i.src = previewPath(select.value);
  });
  wrap.append(select, i);
  return wrap;
}
function grid(...nodes) {
  const g = n("div", "form-grid");
  g.append(...nodes);
  return g;
}
const value = (key) => form.elements.namedItem(key)?.value ?? "";
const checked = (key) => form.elements.namedItem(key)?.checked === true;
const list = (key) =>
  value(key)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
const vals = (keys) => Object.fromEntries(keys.map((k) => [k, value(k)]));
function open(title, draw, save) {
  if (busy) return;
  fields.replaceChildren();
  $("cmsDialogTitle").textContent = title;
  $("cmsDialogError").textContent = "";
  draw();
  saveHandler = save;
  dialog.showModal();
}
function close() {
  if (!busy) {
    dialog.close();
    saveHandler = null;
  }
}
$("cmsClose").addEventListener("click", close);
$("cmsCancel").addEventListener("click", close);
dialog.addEventListener("cancel", (e) => {
  if (busy) e.preventDefault();
});
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!saveHandler || busy) return;
  busy = true;
  $("cmsSave").disabled = true;
  $("cmsDialogError").textContent = "";
  try {
    await saveHandler();
    dialog.close();
    saveHandler = null;
    await refreshData();
    await navigate(current);
    msg("Saved successfully.");
  } catch (error) {
    if (error.status === 401) signedOut("Session expired. Sign in again.");
    else if (dialog.open) $("cmsDialogError").textContent = error.message;
    else fail(error);
  } finally {
    busy = false;
    $("cmsSave").disabled = false;
  }
});
function stat(label, val) {
  const x = n("div", "kpi");
  x.append(n("p", "", label), n("strong", "", String(val)));
  return x;
}
async function dashboard(serial) {
  const products = data.products;
  const stats = n("div", "cms-kpis");
  const inquiryCount = stat(
    "New inquiries",
    data.temporary ? "Unavailable" : "—",
  );
  stats.append(
    stat("Published products", products.filter((p) => p.published).length),
    stat("Draft products", products.filter((p) => !p.published).length),
    inquiryCount,
    stat(
      "Published stories",
      data.state.site.stories.filter((s) => s.published).length,
    ),
  );
  content.append(stats);
  const quick = panel("Quick actions");
  const row = n("div", "cms-quick");
  row.append(
    btn("Add product", () => productEditor(), "primary"),
    btn("Upload image", () => navigate("Media")),
    btn("Edit homepage", () => homeEditor()),
    btn("View inquiries", () => navigate("Inquiries")),
  );
  quick.append(row);
  const recent = panel("Recent inquiries", [
    btn("View all", () => navigate("Inquiries")),
  ]);
  const catalogue = panel("Catalogue snapshot", [
    btn("Manage products", () => navigate("Products")),
  ]);
  const preview = n("div", "cms-dashboard-products");
  for (const product of products.slice(0, 3)) {
    const tile = n("article", "cms-preview-card");
    tile.append(img(product.images[0], product.name));
    const info = n("div");
    info.append(
      n("h3", "", product.name),
      badge(product.published),
      n("p", "cms-muted", statusLabel[product.status] || product.status),
      btn("Edit", () => productEditor(product), "small"),
    );
    tile.append(info);
    preview.append(tile);
  }
  if (!preview.childElementCount)
    preview.append(note("No catalogue products yet."));
  catalogue.append(preview);
  if (data.temporary) {
    recent.append(
      note(
        "Website inquiry submissions are disabled in the local demo. Connect Atlas to manage stored inquiries.",
      ),
    );
    return;
  }
  recent.append(note("Loading inquiries…"));
  try {
    const [latest, newItems] = await Promise.all([
      api("/api/admin/inquiries?page=1"),
      api("/api/admin/inquiries?page=1&status=new"),
    ]);
    if (serial !== requestSerial) return;
    inquiryCount.querySelector("strong").textContent = String(newItems.total);
    recent.querySelector(".cms-form-note")?.remove();
    if (!latest.inquiries.length) recent.append(note("No inquiries yet."));
    else
      for (const q of latest.inquiries.slice(0, 5)) {
        const line = n("div", "cms-row");
        line.append(
          n("p", "", q.name + " · " + q.topic),
          n("span", "cms-pill draft", q.status),
        );
        recent.append(line);
      }
  } catch (e) {
    if (serial === requestSerial) {
      inquiryCount.querySelector("strong").textContent = "Unavailable";
      recent.querySelector(".cms-form-note").textContent = e.message;
    }
  }
}
function products() {
  const p = panel("Public catalogue", [
    btn("New product", () => productEditor(), "primary"),
  ]);
  p.append(
    note(
      "Public product IDs are stable. Link the same ID in Operations → Products & SKUs when needed. Public availability and prices never alter operational stock or costing.",
    ),
  );
  const search = n("input", "cms-search");
  search.type = "search";
  search.placeholder = "Search by product name or ID";
  search.setAttribute("aria-label", "Search products");
  p.append(search);
  const cards = n("div", "cms-products");
  p.append(cards);
  function render() {
    cards.replaceChildren();
    for (const product of data.products.filter((p) =>
      [p.name, p.id, categoryName(p.category)]
        .join(" ")
        .toLowerCase()
        .includes(search.value.trim().toLowerCase()),
    )) {
      const card = n("article", "cms-card");
      card.append(img(product.images[0], product.name));
      const body = n("div", "cms-card-body"),
        top = n("div", "cms-row");
      top.append(
        n("span", "cms-label", categoryName(product.category)),
        badge(product.published),
      );
      body.append(
        top,
        n("h3", "", product.name),
        n("p", "cms-muted", product.id),
        n("p", "", statusLabel[product.status] || product.status),
        n(
          "strong",
          "",
          product.price === null ? "Price not set" : fmt(product.price),
        ),
      );
      const actions = n("div", "cms-row");
      actions.append(
        btn("Edit", () => productEditor(product), "primary small"),
      );
      if (product.published)
        actions.append(
          a(
            "View product",
            "/product.html?id=" + encodeURIComponent(product.id),
            "cms-muted",
          ),
        );
      body.append(actions);
      card.append(body);
      cards.append(card);
    }
    if (!cards.childElementCount) cards.append(note("No products match."));
  }
  search.addEventListener("input", render);
  render();
}
function productEditor(p = null) {
  const v = p ?? {
    id: "",
    name: "",
    category: data.state.categories[0]?.id,
    description: "",
    price: null,
    status: "confirm",
    images: [],
    sizes: [],
    colors: [],
    featured: false,
    published: false,
    imageNote: "",
  };
  open(
    p ? "Edit public product" : "New public product",
    () => {
      fields.append(
        note(
          "Choose Draft to hide a product from the storefront. Set Published to make it public. Add images in Media first.",
        ),
      );
      fields.append(
        grid(
          field("Product ID (immutable)", "id", v.id, {
            max: 80,
            disabled: !!p,
            help: "Lowercase letters, numbers and hyphens.",
          }),
          field("Product name", "name", v.name, { max: 120 }),
          field("Category", "category", v.category, {
            choices: data.state.categories.map((c) => [c.id, c.name]),
          }),
          field("Availability", "status", v.status, {
            choices: Object.entries(statusLabel),
          }),
          field("Price (NPR)", "price", v.price ?? "", {
            type: "number",
            min: 0,
            maxValue: 1000000,
            step: ".01",
            required: false,
          }),
          field("Sizes (comma separated)", "sizes", v.sizes.join(", "), {
            required: false,
          }),
          field("Colours (comma separated)", "colors", v.colors.join(", "), {
            required: false,
          }),
          field("Description", "description", v.description, {
            type: "textarea",
            max: 2500,
            full: true,
          }),
          field("Image note / disclosure", "imageNote", v.imageNote, {
            max: 250,
            required: false,
            full: true,
          }),
          field("Featured on homepage", "featured", v.featured, {
            type: "checkbox",
          }),
          field("Published publicly", "published", v.published, {
            type: "checkbox",
          }),
        ),
      );
      const gallery = grid(
        ...Array.from({ length: 6 }, (_, i) =>
          imageField(
            i === 0 ? "Primary image" : "Gallery image " + (i + 1),
            "image" + i,
            v.images[i] || "",
            i !== 0,
          ),
        ),
      );
      fields.append(gallery);
    },
    async () => {
      const body = {
        ...vals(["name", "category", "status", "description", "imageNote"]),
        id: p?.id || value("id"),
        price: value("price") === "" ? null : Number(value("price")),
        sizes: list("sizes"),
        colors: list("colors"),
        images: Array.from({ length: 6 }, (_, i) => value("image" + i)).filter(
          Boolean,
        ),
        featured: checked("featured"),
        published: checked("published"),
        revision: p?.revision,
      };
      await write(
        p ? "/products/" + encodeURIComponent(p.id) : "/products",
        p ? "PUT" : "POST",
        body,
      );
    },
  );
}
function categories() {
  const p = panel("Catalogue categories", [
    btn("New category", () => categoryEditor(), "primary"),
  ]);
  p.append(
    note(
      "Category IDs are permanent so existing public URLs remain valid. Renaming updates the catalogue label. No destructive deletion.",
    ),
  );
  const table = n("div", "cms-content-grid");
  for (const c of data.state.categories) {
    const row = n("article", "panel");
    row.append(
      n("h3", "", c.name),
      n("p", "cms-muted", c.id),
      n(
        "p",
        "",
        data.products.filter((p) => p.category === c.id).length + " products",
      ),
      btn("Rename", () => categoryEditor(c), "small"),
    );
    table.append(row);
  }
  p.append(table);
}
function categoryEditor(c = null) {
  open(
    c ? "Rename category" : "New category",
    () =>
      fields.append(
        grid(
          field("Category ID", "id", c?.id || "", {
            disabled: !!c,
            max: 50,
            help: "Lowercase letters, numbers and hyphens.",
          }),
          field("Category name", "name", c?.name || "", { max: 60 }),
        ),
      ),
    async () =>
      write("/categories/" + encodeURIComponent(c?.id || value("id")), "PUT", {
        name: value("name"),
        revision: data.revision,
      }),
  );
}
async function optimise(file) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 12_000_000
  )
    throw new Error("Choose a JPEG, PNG or WebP under 12 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width > 16000 || bitmap.height > 16000)
      throw new Error("Image dimensions are too large.");
    const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const q of [0.87, 0.72, 0.52]) {
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/webp", q),
      );
      if (blob && blob.size <= 1_500_000) return blob;
    }
    throw new Error("Image remains too large. Choose a smaller image.");
  } finally {
    bitmap.close();
  }
}
function media() {
  const p = panel("Media library");
  p.append(
    note(
      "Upload only images intended for the public website. Uploads are optimised, stored in MongoDB, and served publicly only when linked to published content. Existing images stay available. No permanent deletion in this release.",
    ),
  );
  const upload = n("form", "cms-upload"),
    label = n("label", "", "JPEG, PNG or WebP"),
    file = n("input");
  file.name = "image";
  file.type = "file";
  file.accept = "image/jpeg,image/png,image/webp";
  file.required = true;
  label.append(file);
  const name = field("Image name", "imageName", "", {
      max: 120,
      help: "Short descriptive name",
    }),
    button = n("button", "primary", "Upload image");
  button.type = "submit";
  upload.append(label, name, button);
  p.append(
    upload,
    n(
      "p",
      "cms-muted",
      data.media.length +
        " / 80 uploaded images · up to 1.5 MB after optimisation",
    ),
  );
  upload.addEventListener("submit", async (e) => {
    e.preventDefault();
    button.disabled = true;
    msg("Optimising image…");
    try {
      const b = await optimise(file.files[0]);
      await api(route + "/media", {
        method: "POST",
        headers: {
          ...headers(),
          "Content-Type": b.type,
          "X-Image-Name": encodeURIComponent(
            upload.elements.imageName.value.trim(),
          ),
        },
        body: b,
      });
      await refreshData();
      await navigate("Media");
      msg("Image uploaded. Select it in a content editor.");
    } catch (error) {
      fail(error);
    } finally {
      button.disabled = false;
    }
  });
  const grid = n("div", "cms-media-grid");
  for (const m of data.media) {
    const item = n("article", "cms-media");
    item.append(
      img(m.path, m.name),
      n("p", "", m.name),
      n(
        "p",
        "cms-muted",
        m.width + " × " + m.height + " · " + Math.ceil(m.size / 1024) + " KB",
      ),
    );
    grid.append(item);
  }
  if (!grid.childElementCount) grid.append(note("No uploaded images yet."));
  p.append(grid);
  const existing = panel("Original website assets");
  const all = n("div", "cms-media-grid");
  for (const image of data.staticImages) {
    const item = n("article", "cms-media");
    item.append(img(image), n("p", "", image.replace("/images/", "")));
    all.append(item);
  }
  existing.append(all);
}
function website() {
  const p = panel("Editable website sections"),
    cards = n("div", "cms-content-grid");
  const home = n("article", "panel");
  home.append(
    n("h3", "", "Homepage"),
    n("p", "", data.state.site.homepage.title),
    btn("Edit homepage", homeEditor, "primary"),
  );
  cards.append(home);
  for (const [key, page] of Object.entries(data.state.site.pages)) {
    const card = n("article", "panel");
    card.append(
      n("h3", "", key[0].toUpperCase() + key.slice(1)),
      n("p", "", page.title),
      btn("Edit page", () => pageEditor(key), "small"),
    );
    cards.append(card);
  }
  p.append(
    cards,
    note(
      "Edits to these text and image sections publish immediately. Navigation, layout, contact processing and privacy language are not editable from the CMS.",
    ),
  );
}
function homeEditor() {
  const h = data.state.site.homepage;
  open(
    "Edit homepage",
    () =>
      fields.append(
        grid(
          field("Hero eyebrow", "eyebrow", h.eyebrow, { max: 100, full: true }),
          field("Hero heading", "title", h.title, { max: 100, full: true }),
          field("Hero description", "description", h.description, {
            type: "textarea",
            max: 350,
            full: true,
          }),
          imageField("Hero image", "image", h.image),
          field("Hero image description", "imageAlt", h.imageAlt, {
            max: 180,
            full: true,
          }),
          field("Feature heading", "featureTitle", h.featureTitle, {
            max: 100,
          }),
          field("Feature text", "featureText", h.featureText, {
            type: "textarea",
            max: 350,
            full: true,
          }),
          imageField("Feature image", "featureImage", h.featureImage),
          field("Feature image description", "featureAlt", h.featureAlt, {
            max: 180,
            full: true,
          }),
          field("Closing heading", "closingTitle", h.closingTitle, {
            max: 100,
            full: true,
          }),
          field("Closing text", "closingText", h.closingText, {
            max: 350,
            full: true,
          }),
        ),
      ),
    () =>
      write("/home", "PUT", {
        ...vals(Object.keys(h)),
        revision: data.revision,
      }),
  );
}
function pageEditor(key) {
  const p = data.state.site.pages[key],
    slots = data.pageImageSlots?.[key] ?? [];
  open(
    "Edit " + key + " page",
    () => {
      fields.append(
        grid(
          field("Heading", "title", p.title, { max: 120, full: true }),
          field("Introduction", "description", p.description, {
            type: "textarea",
            max: 600,
            full: true,
          }),
          ...(p.image
            ? [
                imageField("Cover image", "image", p.image),
                field("Cover image description", "imageAlt", p.imageAlt, {
                  max: 180,
                  full: true,
                }),
              ]
            : []),
        ),
      );
      if (slots.length) {
        fields.append(
          n("h3", "", "Page photographs"),
          note(
            "Choose from the Media library or an original image. For optional photographs, select None to hide the image. Add a description for each selected image.",
          ),
        );
        for (const slot of slots) {
          const v = p.images?.[slot.key] ?? slot;
          fields.append(
            grid(
              imageField(
                slot.label,
                "photo-" + slot.key,
                v.image,
                !!slot.optional,
              ),
              field(
                slot.label + " description",
                "alt-" + slot.key,
                v.imageAlt,
                { max: 180, full: true, required: !slot.optional },
              ),
            ),
          );
        }
      }
    },
    () => {
      const images = Object.fromEntries(
        slots.map((slot) => [
          slot.key,
          {
            image: value("photo-" + slot.key),
            imageAlt: value("alt-" + slot.key),
          },
        ]),
      );
      return write("/pages/" + key, "PUT", {
        ...vals([
          "title",
          "description",
          ...(p.image ? ["image", "imageAlt"] : []),
        ]),
        images,
        revision: data.revision,
      });
    },
  );
}
function stories() {
  const p = panel("Stories", [
    btn("New story", () => storyEditor(), "primary"),
  ]);
  p.append(
    note(
      "Published stories appear in Latest stories on the existing Stories page. Drafts remain private.",
    ),
  );
  const cards = n("div", "cms-products");
  for (const s of data.state.site.stories) {
    const item = n("article", "cms-card");
    item.append(img(s.image, s.imageAlt));
    const body = n("div", "cms-card-body");
    body.append(
      badge(s.published),
      n("h3", "", s.title),
      n("p", "", s.excerpt),
      btn("Edit", () => storyEditor(s), "small primary"),
    );
    item.append(body);
    cards.append(item);
  }
  if (!cards.childElementCount) cards.append(note("No CMS stories yet."));
  p.append(cards);
}
function storyEditor(s = null) {
  const v = s ?? {
    id: "",
    title: "",
    excerpt: "",
    body: "",
    image: "",
    imageAlt: "",
    published: false,
  };
  open(
    s ? "Edit story" : "New story",
    () =>
      fields.append(
        grid(
          field("Story ID", "id", v.id, { max: 80, disabled: !!s }),
          field("Title", "title", v.title, { max: 120 }),
          field("Short summary", "excerpt", v.excerpt, {
            max: 250,
            type: "textarea",
            full: true,
          }),
          field("Story text", "body", v.body, {
            max: 6000,
            type: "textarea",
            rows: 8,
            full: true,
          }),
          imageField("Cover image", "image", v.image),
          field("Image description", "imageAlt", v.imageAlt, {
            max: 180,
            full: true,
          }),
          field("Published publicly", "published", v.published, {
            type: "checkbox",
          }),
        ),
      ),
    () =>
      write(
        s ? "/stories/" + encodeURIComponent(s.id) : "/stories",
        s ? "PUT" : "POST",
        {
          id: s?.id || value("id"),
          ...vals(["title", "excerpt", "body", "image", "imageAlt"]),
          published: checked("published"),
          revision: data.revision,
        },
      ),
  );
}
function promotion() {
  const p = panel("Homepage announcement", [
    btn(
      "Edit announcement",
      () => {
        const v = data.state.site.promotion;
        open(
          "Edit promotion",
          () =>
            fields.append(
              grid(
                field("Show on homepage", "enabled", v.enabled, {
                  type: "checkbox",
                  full: true,
                }),
                field("Message", "text", v.text, {
                  max: 180,
                  required: false,
                  full: true,
                }),
                field("Destination", "link", v.link, {
                  choices: [
                    ["/shop.html", "Shop"],
                    ["/contact.html", "Contact"],
                    ["/beyond.html", "Beyond"],
                    ["/stories.html", "Stories"],
                    ["/identity.html", "Identity"],
                    ["/about.html", "About"],
                  ],
                }),
                field("Link label", "label", v.label, { max: 40 }),
              ),
            ),
          () =>
            write("/promotion", "PUT", {
              ...vals(["text", "link", "label"]),
              enabled: checked("enabled"),
              revision: data.revision,
            }),
        );
      },
      "primary",
    ),
  ]);
  const v = data.state.site.promotion;
  p.append(
    n("p", "", v.enabled ? v.text : "No active announcement."),
    note(
      "Announcements are informational only. They do not change selling prices, discounts or inventory.",
    ),
  );
}
function settings() {
  const p = panel("Website settings", [
      btn("Edit settings", settingsEditor, "primary"),
    ]),
    s = data.state.site.settings;
  for (const [label, key] of [
    ["Public name", "displayName"],
    ["Footer tagline", "footerTagline"],
    ["Contact email", "email"],
    ["Contact phone", "phone"],
    ["Instagram", "instagram"],
    ["Facebook", "facebook"],
    ["TikTok", "tiktok"],
    ["Homepage title", "homeTitle"],
    ["Homepage description", "homeDescription"],
  ]) {
    const row = n("div", "cms-row");
    row.append(n("strong", "", label), n("p", "", s[key] || "Not set"));
    p.append(row);
  }
  p.append(
    note(
      "These are public display settings, not company invoice details or server environment variables. Homepage browser metadata changes after the page loads; server-rendered SEO is outside this batch.",
    ),
  );
}
function settingsEditor() {
  const s = data.state.site.settings;
  open(
    "Edit public settings",
    () =>
      fields.append(
        grid(
          field("Public business name", "displayName", s.displayName, {
            max: 80,
          }),
          field("Footer tagline", "footerTagline", s.footerTagline, {
            max: 120,
          }),
          field("Email", "email", s.email, {
            type: "email",
            max: 150,
            required: false,
          }),
          field("Phone", "phone", s.phone, { max: 40, required: false }),
          ...["instagram", "facebook", "tiktok"].map((k) =>
            field(k + " URL", k, s[k], {
              type: "url",
              max: 220,
              required: false,
              full: true,
            }),
          ),
          field("Homepage browser title", "homeTitle", s.homeTitle, {
            max: 100,
            full: true,
          }),
          field("Homepage description", "homeDescription", s.homeDescription, {
            max: 180,
            full: true,
          }),
        ),
      ),
    () =>
      write("/settings", "PUT", {
        ...vals(Object.keys(s)),
        revision: data.revision,
      }),
  );
}
async function renderInquiries(serial) {
  const p = panel("Website inquiries");
  const top = n("div", "cms-top"),
    label = n("label", "", "Filter by status");
  const filter = n("select");
  for (const [v, t] of [
    ["", "All inquiries"],
    ["new", "New"],
    ["contacted", "Contacted"],
    ["closed", "Closed"],
  ]) {
    const o = n("option", "", t);
    o.value = v;
    filter.append(o);
  }
  filter.value = inquiryFilter;
  label.append(filter);
  top.append(label);
  p.append(top);
  filter.addEventListener("change", () => {
    inquiryFilter = filter.value;
    inquiryPage = 1;
    navigate("Inquiries");
  });
  if (owner() && data?.temporary) {
    p.append(
      note(
        "Live inquiries are unavailable in the local demo. Connect the isolated or live MongoDB database as appropriate. The public form remains disabled in this demo.",
      ),
    );
    return;
  }
  const status = note("Loading…");
  p.append(status);
  try {
    inquiries = await api(
      "/api/admin/inquiries?" +
        new URLSearchParams({
          page: String(inquiryPage),
          status: inquiryFilter,
        }),
    );
  } catch (e) {
    if (serial !== requestSerial) return;
    status.textContent = e.message;
    if (e.status === 401) fail(e);
    return;
  }
  if (serial !== requestSerial) return;
  status.textContent = inquiries.total + " inquiries";
  inquiryPage = inquiries.page;
  for (const q of inquiries.inquiries) {
    const card = n("article", "cms-inquiry"),
      row = n("div", "cms-row"),
      title = n("div");
    title.append(
      n("h3", "", q.name + " — " + q.topic),
      n("p", "cms-muted", new Date(q.createdAt).toLocaleString()),
    );
    const s = n("select");
    s.setAttribute("aria-label", "Inquiry status");
    for (const value of ["new", "contacted", "closed"]) {
      const o = n("option", "", value);
      o.value = value;
      s.append(o);
    }
    s.value = q.status;
    s.addEventListener("change", async () => {
      s.disabled = true;
      try {
        await api(
          "/api/admin/inquiries/" + encodeURIComponent(q._id) + "/status",
          {
            method: "PATCH",
            headers: headers(),
            body: JSON.stringify({ status: s.value }),
          },
        );
        await navigate("Inquiries");
        msg("Inquiry updated.");
      } catch (e) {
        s.value = q.status;
        fail(e);
      } finally {
        s.disabled = false;
      }
    });
    row.append(title, s);
    card.append(
      row,
      n("p", "", "Email: " + q.email),
      n("p", "", "Phone: " + (q.phone || "—")),
      n("p", "", q.message),
    );
    for (const item of q.items || [])
      card.append(
        n(
          "p",
          "cms-muted",
          item.name + " · " + (item.size || "No size") + " × " + item.quantity,
        ),
      );
    if (q.topic === "clothing")
      card.append(
        a(
          "Prepare quotation",
          "/operations?inquiry=" + encodeURIComponent(q._id),
          "document-link",
        ),
      );
    p.append(card);
  }
  if (!inquiries.inquiries.length) p.append(note("No inquiries in this view."));
  const pagination = n("div", "cms-pagination"),
    prev = btn("Previous", () => {
      inquiryPage--;
      navigate("Inquiries");
    }),
    next = btn("Next", () => {
      inquiryPage++;
      navigate("Inquiries");
    });
  prev.disabled = inquiryPage <= 1;
  next.disabled = inquiryPage >= inquiries.pages;
  pagination.append(
    prev,
    n("span", "", "Page " + inquiryPage + " of " + inquiries.pages),
    next,
  );
  p.append(pagination);
}
try {
  await checkSession();
} catch (error) {
  loginMsg(error.message, true);
}
