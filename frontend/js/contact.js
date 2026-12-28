import { api, element } from "./api.js";
import { getBag, clearBag } from "./cart.js";
import { configPromise } from "./main.js";

const form = document.getElementById("inquiryForm");
const notice = document.getElementById("formNotice");
const included = document.getElementById("includedItems");
const status = document.getElementById("formStatus");
const send = document.getElementById("sendInquiry");
const params = new URLSearchParams(location.search);
const includeBag = params.get("bag") === "1";
function renderItems() {
  included.replaceChildren();
  const items =
    includeBag && form.elements.topic.value === "clothing" ? getBag() : [];
  if (items.length) {
    included.append(element("h3", "", "Included products"));
    for (const item of items)
      included.append(
        element(
          "p",
          "small",
          `${item.name} · ${item.size || "No size specified"} × ${item.quantity}`,
        ),
      );
  }
  send.textContent = "Send inquiry";
}
if (form) {
  const topic = form.elements.topic;
  if ([...topic.options].some((option) => option.value === params.get("topic")))
    topic.value = params.get("topic");
  if (includeBag) topic.value = "clothing";
  renderItems();
  window.addEventListener("bis:bag-change", renderItems);
  topic.addEventListener("change", renderItems);
  const config = await configPromise;
  notice.textContent = config.inquiriesEnabled
    ? config.mode === "demo"
      ? "Demo database enabled. Use fictitious contact details only."
      : "Your inquiry will be saved for follow-up."
    : "Read-only preview: inquiries are disabled until the database is configured.";
  send.disabled = !config.inquiriesEnabled;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!config.inquiriesEnabled || send.disabled) return;
    send.disabled = true;
    send.textContent = "Sending…";
    status.className = "";
    status.textContent = "";
    const data = new FormData(form);
    const payload = {
      name: data.get("name"),
      email: data.get("email"),
      phone: data.get("phone"),
      topic: data.get("topic"),
      message: data.get("message"),
      website: data.get("website"),
      consent: data.get("consent") === "on",
      items:
        includeBag && data.get("topic") === "clothing"
          ? getBag().map(({ productId, size, quantity }) => ({
              productId,
              size,
              quantity,
            }))
          : [],
    };
    try {
      const response = await api("/api/inquiries", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      status.className = "status-success";
      status.textContent =
        response.message + " Reference: " + response.reference;
      form.reset();
      if (payload.items.length) clearBag();
      renderItems();
    } catch (error) {
      status.className = "status-error";
      status.textContent = error.message;
    } finally {
      send.disabled = false;
      send.textContent = "Send inquiry";
    }
  });
}
