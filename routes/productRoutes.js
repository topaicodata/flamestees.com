import { Router } from "express";
import { listProducts, getProduct } from "../services/productService.js";
import { asyncRoute } from "../middleware/errorHandler.js";

export const productRouter = Router();
productRouter.get(
  "/",
  asyncRoute(async (req, res) => {
    const products = await listProducts();
    res.json({ products });
  }),
);
productRouter.get(
  "/:id",
  asyncRoute(async (req, res) => {
    if (!/^[a-z0-9-]{1,80}$/.test(req.params.id))
      return res.status(404).json({ error: "Product not found." });
    const product = await getProduct(req.params.id);
    if (!product) return res.status(404).json({ error: "Product not found." });
    res.json({ product });
  }),
);
