import { api } from "./api.js";
import { setupBag } from "./cart.js";
import "./site-content.js";

// Shared navigation, mobile menu, application status and inquiry bag.
const menu = document.getElementById("menuButton");
const nav = document.getElementById("siteNav");
if (menu && nav) {
  function setOpen(open) {
    nav.classList.toggle("open", open);
    menu.setAttribute("aria-expanded", String(open));
    menu.setAttribute("aria-label", open ? "Close menu" : "Open menu");
  }
  menu.addEventListener("click", () =>
    setOpen(menu.getAttribute("aria-expanded") !== "true"),
  );
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") setOpen(false);
  });
  nav
    .querySelectorAll("a")
    .forEach((a) => a.addEventListener("click", () => setOpen(false)));
}
setupBag();

export const configPromise = api("/api/config")
  .then((config) => {
    const banner = document.getElementById("previewBar");
    if (banner && config.mode === "live") banner.hidden = true;
    if (banner && config.mode === "demo" && config.inquiriesEnabled)
      banner.textContent =
        "DEMO · Use fictitious details only. No orders or bookings.";
    const trekLaunch = document.getElementById("trekLaunch");
    if (trekLaunch && config.trekUrl) {
      trekLaunch.href = config.trekUrl;
      trekLaunch.textContent = "Open HimalayaTrail demo";
      trekLaunch.target = "_blank";
      trekLaunch.rel = "noopener noreferrer";
    }
    return config;
  })
  .catch(() => ({ mode: "demo", inquiriesEnabled: false, trekUrl: "" }));

let toastTimer;
export function notify(message) {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 3500);
}
