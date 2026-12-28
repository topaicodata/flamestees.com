import { Router } from "express";
import { validateInquiry } from "../middleware/validation.js";
import { asyncRoute, requireOrigin } from "../middleware/errorHandler.js";
import { inquiryLimit } from "../middleware/rateLimiter.js";
import { createInquiry, inquiriesEnabled } from "../services/inquiryService.js";

export function makeInquiryRouter(config) {
  const router = Router();
  router.post(
    "/",
    requireOrigin(config),
    inquiryLimit,
    asyncRoute(async (req, res) => {
      if (!inquiriesEnabled())
        return res
          .status(503)
          .json({ error: "This preview does not receive inquiries yet." });
      const payload = await validateInquiry(req.body);
      const inquiry = await createInquiry(payload);
      // Respond only after MongoDB confirms persistence.
      res
        .status(201)
        .json({
          message: "Inquiry received. This is not an order or booking.",
          reference: String(inquiry._id),
        });
    }),
  );
  return router;
}
