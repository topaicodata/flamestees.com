import express, { Router } from "express";
import { PAGE_IMAGE_SLOTS } from "./defaults.js";
import { rateLimit } from "express-rate-limit";
import { asyncRoute, requireOrigin } from "../middleware/errorHandler.js";
import {
  listAdminProducts,
  createProduct,
  updateProduct,
  isPublishedImage,
} from "../services/productService.js";
import {
  staticImages,
  mediaId,
  siteReferences,
  publicSite,
  revision,
  fail,
  validateProduct,
  validateCategory,
  validateHome,
  validatePage,
  validateSettings,
  validatePromotion,
  validateStory,
} from "./validation.js";
import { validateUpload, sendImage, MAX_BYTES } from "./media.js";
const uploadLimit = rateLimit({
  windowMs: 60_000,
  limit: 12,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Too many image uploads. Try again in a minute." },
});
export function publicCmsRouter(repo) {
  const r = Router();
  r.get(
    "/site",
    asyncRoute(async (req, res) => {
      const { state } = await repo.read();
      res.json(publicSite(state));
    }),
  );
  r.get(
    "/media/:id",
    asyncRoute(async (req, res) => {
      if (!mediaId.test(req.params.id))
        return res.status(404).json({ error: "Image not found." });
      const path = "/api/media/" + req.params.id,
        { state } = await repo.read();
      if (!siteReferences(state, path) && !(await isPublishedImage(path)))
        return res.status(404).json({ error: "Image not found." });
      sendImage(res, await repo.getMedia(req.params.id));
    }),
  );
  return r;
}
export function adminCmsRouter(config, repo, requireAdmin, requireOwner, csrf) {
  const r = Router();
  r.use(requireAdmin, requireOwner);
  const write = [requireOrigin(config), csrf];
  r.get(
    "/",
    asyncRoute(async (req, res) => {
      const { state, revision } = await repo.read();
      res.json({
        state,
        revision,
        pageImageSlots: PAGE_IMAGE_SLOTS,
        products: await listAdminProducts(),
        media: await repo.listMedia(),
        staticImages,
        temporary: config.operationsDemo,
      });
    }),
  );
  r.post(
    "/products",
    ...write,
    asyncRoute(async (req, res) => {
      const { state } = await repo.read(),
        p = await validateProduct(req.body, state.categories, repo);
      res.status(201).json({ product: await createProduct(p) });
    }),
  );
  r.put(
    "/products/:id",
    ...write,
    asyncRoute(async (req, res) => {
      const { state } = await repo.read(),
        p = await validateProduct(
          req.body,
          state.categories,
          repo,
          req.params.id,
        );
      res.json({
        product: await updateProduct(
          req.params.id,
          p,
          revision(req.body?.revision),
        ),
      });
    }),
  );
  r.put(
    "/categories/:id",
    ...write,
    asyncRoute(async (req, res) => {
      const c = validateCategory({ ...req.body, id: req.params.id });
      const result = await repo.mutate(revision(req.body?.revision), (s) => {
        const existing = s.categories.find((x) => x.id === c.id);
        if (
          s.categories.some(
            (x) =>
              x.id !== c.id && x.name.toLowerCase() === c.name.toLowerCase(),
          )
        )
          fail("Category name already exists.", 409);
        if (existing) existing.name = c.name;
        else {
          if (s.categories.length >= 40) fail("Category limit reached.", 409);
          s.categories.push(c);
        }
      });
      res.json({ revision: result.revision });
    }),
  );
  r.put(
    "/home",
    ...write,
    asyncRoute(async (req, res) => {
      const v = await validateHome(req.body, repo);
      res.json({
        revision: (
          await repo.mutate(
            revision(req.body?.revision),
            (s) => (s.site.homepage = v),
          )
        ).revision,
      });
    }),
  );
  r.put(
    "/pages/:key",
    ...write,
    asyncRoute(async (req, res) => {
      const v = await validatePage(req.params.key, req.body, repo);
      res.json({
        revision: (
          await repo.mutate(
            revision(req.body?.revision),
            (s) => (s.site.pages[req.params.key] = v),
          )
        ).revision,
      });
    }),
  );
  r.put(
    "/settings",
    ...write,
    asyncRoute(async (req, res) => {
      const v = validateSettings(req.body);
      res.json({
        revision: (
          await repo.mutate(
            revision(req.body?.revision),
            (s) => (s.site.settings = v),
          )
        ).revision,
      });
    }),
  );
  r.put(
    "/promotion",
    ...write,
    asyncRoute(async (req, res) => {
      const v = validatePromotion(req.body);
      res.json({
        revision: (
          await repo.mutate(
            revision(req.body?.revision),
            (s) => (s.site.promotion = v),
          )
        ).revision,
      });
    }),
  );
  r.post(
    "/stories",
    ...write,
    asyncRoute(async (req, res) => {
      const v = await validateStory(req.body, repo);
      const result = await repo.mutate(revision(req.body?.revision), (s) => {
        if (s.site.stories.some((x) => x.id === v.id))
          fail("Story ID already exists.", 409);
        if (s.site.stories.length >= 40) fail("Story limit reached.", 409);
        s.site.stories.push(v);
      });
      res.status(201).json({ revision: result.revision });
    }),
  );
  r.put(
    "/stories/:id",
    ...write,
    asyncRoute(async (req, res) => {
      const v = await validateStory(req.body, repo, req.params.id);
      const result = await repo.mutate(revision(req.body?.revision), (s) => {
        const i = s.site.stories.findIndex((x) => x.id === req.params.id);
        if (i < 0) fail("Story not found.", 404);
        s.site.stories[i] = v;
      });
      res.json({ revision: result.revision });
    }),
  );
  r.post(
    "/media",
    ...write,
    uploadLimit,
    express.raw({
      type: ["image/jpeg", "image/png", "image/webp"],
      limit: MAX_BYTES,
      inflate: false,
    }),
    asyncRoute(async (req, res) => {
      let name;
      try {
        name = decodeURIComponent(req.get("x-image-name") || "Website image");
      } catch {
        fail("Invalid image name.");
      }
      const asset = validateUpload(req.body, req.headers["content-type"], name);
      res.status(201).json({ media: await repo.addMedia(asset) });
    }),
  );
  r.get(
    "/media/:id",
    asyncRoute(async (req, res) => {
      if (!mediaId.test(req.params.id))
        return res.status(404).json({ error: "Image not found." });
      sendImage(res, await repo.getMedia(req.params.id));
    }),
  );
  return r;
}
