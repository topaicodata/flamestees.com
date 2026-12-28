import { api, element, safeImage, categoryLabel } from "./api.js";
// The original static website remains intact if the server cannot load CMS data.
const txt = (selector, value) => {
  const el = document.querySelector(selector);
  if (el && typeof value === "string") el.textContent = value;
};
const photo = (selector, src, alt) => {
  const el = document.querySelector(selector);
  if (el && src) {
    el.src = safeImage(src);
    el.alt = alt || "";
  }
};
const link = (label, href, external = false) => {
  const a = element("a", "", label);
  a.href = href;
  if (external) {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
  return a;
};
export const sitePromise = api("/api/site")
  .then((site) => {
    for (const c of site.categories || []) categoryLabel[c.id] = c.name;
    const name =
      location.pathname
        .replace(/\/+$/, "")
        .split("/")
        .pop()
        .replace(/\.html$/, "") || "index";
    if (name === "index") {
      const h = site.homepage;
      txt(".home-hero .eyebrow", h.eyebrow);
      const title = document.querySelector(".home-hero h1");
      if (title) {
        title.replaceChildren(document.createTextNode(h.title));
        if (h.title === "B I S NEPAL") title.append(element("span", "", "."));
      }
      txt(".home-hero .hero-copy > p:last-of-type", h.description);
      photo(".home-hero img", h.image, h.imageAlt);
      txt(".feature-banner h2", h.featureTitle);
      txt(".feature-banner .feature-copy > p:last-of-type", h.featureText);
      photo(".feature-banner img", h.featureImage, h.featureAlt);
      txt(".closing h2", h.closingTitle);
      txt(".closing p", h.closingText);
      if (site.settings.homeTitle) document.title = site.settings.homeTitle;
      const meta = document.querySelector('meta[name="description"]');
      if (meta && site.settings.homeDescription)
        meta.content = site.settings.homeDescription;
      if (site.promotion) {
        const banner = element("div", "cms-promotion"),
          copy = element("span", "", site.promotion.text);
        const a = link(site.promotion.label, site.promotion.link);
        banner.append(copy, a);
        document.querySelector("main")?.prepend(banner);
      }
    } else if (site.pages[name]) {
      const p = site.pages[name];
      const intro =
        document.querySelector(".subhero-content") ||
        document.querySelector(".page-intro");
      if (intro) {
        const h = intro.querySelector("h1");
        if (h) h.textContent = p.title;
        const desc = [...intro.querySelectorAll("p")].find(
          (el) => !el.classList.contains("eyebrow"),
        );
        if (desc) desc.textContent = p.description;
        const disclaimer =
          "This form creates an inquiry, not an order, payment, reservation or travel booking.";
        if (name === "contact" && !p.description.includes(disclaimer))
          intro.append(element("p", "small", disclaimer));
      }
      if (p.image) photo(".subhero img", p.image, p.imageAlt);
      // Fixed image locations are explicit in the page markup, rather than relying
      // on image order or replacing catalogue/product/story photographs.
      for (const el of document.querySelectorAll("img[data-cms-image]")) {
        const slot = p.images?.[el.dataset.cmsImage];
        if (slot?.image) {
          el.src = safeImage(slot.image);
          el.alt = slot.imageAlt || "";
        }
      }
      // Shop and Contact have no default photographs; the empty figures contribute
      // no visible space or image requests until configured.
      for (const figure of document.querySelectorAll("[data-cms-photo-slot]")) {
        const slot = p.images?.[figure.dataset.cmsPhotoSlot];
        if (!slot?.image) {
          figure.hidden = true;
          figure.replaceChildren();
          continue;
        }
        const img = element("img");
        img.src = safeImage(slot.image);
        img.alt = slot.imageAlt || "";
        img.decoding = "async";
        img.loading =
          figure.dataset.cmsPhotoSlot === "bottom" ? "lazy" : "eager";
        figure.replaceChildren(img);
        figure.hidden = false;
      }
    }
    if (name === "stories" && site.stories.length) {
      const section = element("section", "section wrap cms-stories");
      section.append(element("h2", "", "Latest stories"));
      const grid = element("div", "two-grid");
      for (const s of site.stories) {
        const article = element("article", "editorial-card"),
          img = element("img");
        img.src = safeImage(s.image);
        img.alt = s.imageAlt;
        img.loading = "lazy";
        const body = element("div");
        body.append(element("h3", "", s.title), element("p", "", s.excerpt));
        const details = element("details"),
          summary = element("summary", "", "Read story");
        details.append(summary, element("p", "cms-story-text", s.body));
        body.append(details);
        article.append(img, body);
        grid.append(article);
      }
      section.append(grid);
      const before = document.querySelector(".closing");
      if (before) before.before(section);
      else document.querySelector("main")?.append(section);
    }
    const footer = document.querySelector(".footer-bottom");
    if (footer) {
      const spans = footer.querySelectorAll("span");
      if (spans[0]) spans[0].textContent = "© " + site.settings.displayName;
      if (spans[1]) spans[1].textContent = site.settings.footerTagline;
    }
    const connect = document.querySelector(".footer-grid > div:last-child");
    if (connect) {
      const s = site.settings;
      if (s.email) connect.append(link(s.email, "mailto:" + s.email));
      if (s.phone)
        connect.append(link(s.phone, "tel:" + s.phone.replace(/[^+\d]/g, "")));
      for (const [k, label] of [
        ["instagram", "Instagram"],
        ["facebook", "Facebook"],
        ["tiktok", "TikTok"],
      ])
        if (s[k]) connect.append(link(label, s[k], true));
    }
    return site;
  })
  .catch(() => null);
