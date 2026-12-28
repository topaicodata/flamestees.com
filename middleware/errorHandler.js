// Never log request bodies, database URIs, contact details or secrets.
export const asyncRoute = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  const status =
    Number.isInteger(error.status) &&
    error.status >= 400 &&
    (error.status < 500 || error.status === 503)
      ? error.status
      : 500;
  if (status === 500) console.error("Request failed:", error.name);
  res
    .status(status)
    .json({
      error:
        status === 500
          ? "Unable to complete this request."
          : status === 413
            ? "Request is too large."
            : error.type === "entity.parse.failed"
              ? "Invalid JSON request."
              : error.message,
    });
}

export function requireOrigin(config) {
  return (req, res, next) => {
    const origin = req.get("origin");
    const localAlternate =
      !config.production &&
      config.publicOrigin === `http://localhost:${config.port}` &&
      origin === `http://127.0.0.1:${config.port}`;
    if (origin !== config.publicOrigin && !localAlternate)
      return res.status(403).json({ error: "Request origin not allowed." });
    next();
  };
}
