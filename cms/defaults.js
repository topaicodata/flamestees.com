export const DEFAULT_CATEGORIES = [
  { id: "trekking", name: "Trekking" },
  { id: "riding", name: "Riding" },
  { id: "fitness", name: "Fitness" },
  { id: "tactical", name: "Tactical-inspired" },
  { id: "everyday", name: "Everyday" },
];
// Fixed, named photo locations. Existing HTML keeps its original images and
// optional empty locations remain hidden until the owner chooses a photo.
export const PAGE_IMAGE_SLOTS = {
  about: [
    {
      key: "workshop",
      label: "Workshop feature image",
      image: "/images/legacy-theme/Garment.webp",
      imageAlt: "Garment workshop from the original Flames Tees archive",
    },
    {
      key: "beyond",
      label: "Beyond card image",
      image: "/images/beyond.webp",
      imageAlt: "Travel & adventure — illustrative image",
    },
    {
      key: "identity",
      label: "Identity card image",
      image: "/images/identity.webp",
      imageAlt: "Outdoor & lifestyle apparel — illustrative image",
    },
    {
      key: "stories",
      label: "Stories card image",
      image: "/images/stories.webp",
      imageAlt: "Photography & experiences — illustrative image",
    },
  ],
  beyond: [
    {
      key: "himalayatrail",
      label: "HimalayaTrail feature image",
      image: "/images/hero.webp",
      imageAlt: "Illustrative mountain trekking landscape",
    },
    {
      key: "trekking",
      label: "Trekking & hiking card image",
      image: "/images/beyond.webp",
      imageAlt: "Illustrative hikers in alpine terrain",
    },
    {
      key: "riding",
      label: "Riding & road travel card image",
      image: "/images/riding.webp",
      imageAlt: "Illustrative motorcycle touring scene",
    },
  ],
  identity: [
    {
      key: "trekking",
      label: "Trekking collection image",
      image: "/images/beyond.webp",
      imageAlt: "Trekking illustrative outdoor photograph",
    },
    {
      key: "riding",
      label: "Riding collection image",
      image: "/images/riding.webp",
      imageAlt: "Riding illustrative outdoor photograph",
    },
    {
      key: "fitness",
      label: "Fitness collection image",
      image: "/images/fitness.webp",
      imageAlt: "Fitness illustrative outdoor photograph",
    },
    {
      key: "tactical",
      label: "Tactical collection image",
      image: "/images/tactical.webp",
      imageAlt: "Tactical illustrative outdoor photograph",
    },
  ],
  stories: [
    {
      key: "high-trails",
      label: "High trails card image",
      image: "/images/hero.webp",
      imageAlt: "Illustrative high mountain trail",
    },
    {
      key: "roads",
      label: "Roads less travelled card image",
      image: "/images/riding.webp",
      imageAlt: "Illustrative mountain road",
    },
    {
      key: "people",
      label: "People of the trail card image",
      image: "/images/beyond.webp",
      imageAlt: "Illustrative hikers on a ridge",
    },
    {
      key: "lens",
      label: "Through the lens card image",
      image: "/images/stories.webp",
      imageAlt: "Illustrative photographer at a viewpoint",
    },
  ],
  shop: [
    {
      key: "cover",
      label: "Cover image (optional)",
      image: "",
      imageAlt: "",
      optional: true,
    },
    {
      key: "bottom",
      label: "Bottom image (optional)",
      image: "",
      imageAlt: "",
      optional: true,
    },
  ],
  contact: [
    {
      key: "cover",
      label: "Cover image (optional)",
      image: "",
      imageAlt: "",
      optional: true,
    },
    {
      key: "bottom",
      label: "Bottom image (optional)",
      image: "",
      imageAlt: "",
      optional: true,
    },
  ],
};
export const DEFAULT_SITE = {
  homepage: {
    eyebrow: "Life Outside · Beyond · Identity · Stories",
    title: "B I S NEPAL",
    description:
      "For the trail, the ride, the everyday — and everything we discover along the way.",
    image: "/images/legacy-theme/joggingflip.webp",
    imageAlt:
      "Trail runner on a hillside, from the original Flames Tees website",
    featureTitle: "From the trail.",
    featureText:
      "Explore the landscapes, people and moments that shape our outdoor life.",
    featureImage: "/images/stories.webp",
    featureAlt: "Illustrative photographer overlooking Himalayan mountains",
    closingTitle: "Let's go beyond.",
    closingText:
      "Have a product question, a travel idea or a photography collaboration?",
  },
  pages: {
    about: {
      title: "Beyond. Identity. Stories.",
      description:
        "B I S is the next chapter of Flames Tees, combining a background in clothing with a passion for Nepal's outdoors and photography.",
    },
    beyond: {
      title: "Find your next adventure.",
      description:
        "Discover the landscapes, trails and roads that inspire B I S.",
      image: "/images/beyond.webp",
      imageAlt: "Beyond illustrative outdoor photograph",
    },
    identity: {
      title: "Made for the way you move.",
      description:
        "Outdoor apparel concepts and selected legacy styles. Explore the catalogue or register your interest.",
      image: "/images/legacy-theme/Tees.webp",
      imageAlt: "Clothing on a rack, from the original Flames Tees website",
    },
    stories: {
      title: "Every trail has a story.",
      description:
        "Photography, landscapes and the human moments that make a journey memorable.",
      image: "/images/stories.webp",
      imageAlt: "Stories illustrative outdoor photograph",
    },
    shop: {
      title: "The outdoor edit.",
      description:
        "Explore apparel by activity. Legacy styles are not confirmed stock, and concepts are not yet available for purchase.",
    },
    contact: {
      title: "Let's talk.",
      description:
        "Tell us what interests you. This form creates an inquiry, not an order, payment, reservation or travel booking.",
    },
  },
  settings: {
    displayName: "B I S Nepal",
    footerTagline: "Designed around the outdoor life.",
    email: "",
    phone: "",
    instagram: "",
    facebook: "",
    tiktok: "",
    homeTitle: "Life Outside | B I S Nepal",
    homeDescription:
      "B I S Nepal explores outdoor clothing, travel and photography through Beyond, Identity and Stories.",
  },
  promotion: { enabled: false, text: "", link: "/shop.html", label: "Explore" },
  stories: [],
};
// Add only missing slot properties to existing CMS records. A deliberate empty
// optional image remains empty; saved text, media and all other CMS data survive.
export function withPageImageDefaults(state) {
  const pages = { ...state.site.pages };
  for (const [key, slots] of Object.entries(PAGE_IMAGE_SLOTS)) {
    const page = pages[key] ?? structuredClone(DEFAULT_SITE.pages[key]);
    const images = { ...page.images };
    for (const slot of slots) {
      const existing = images[slot.key];
      images[slot.key] = {
        image: existing?.image ?? slot.image,
        imageAlt: existing?.imageAlt ?? slot.imageAlt,
      };
    }
    pages[key] = { ...page, images };
  }
  return { ...state, site: { ...state.site, pages } };
}
export function defaultState() {
  return withPageImageDefaults({
    categories: structuredClone(DEFAULT_CATEGORIES),
    site: structuredClone(DEFAULT_SITE),
  });
}
