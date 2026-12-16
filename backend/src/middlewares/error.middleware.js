const logger = require("../lib/logger");
const { captureException } = require("../lib/sentry");

const errorHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err?.statusCode ?? err?.status;
  const statusCode =
    Number.isInteger(status) && status >= 400 && status < 600
      ? status
      : 500;

  if (statusCode < 500) {
    return res.status(statusCode).json({
      success: false,
      message: err?.type === "entity.parse.failed"
        ? "El cuerpo de la solicitud no es JSON válido"
        : err?.message || "Error en la solicitud",
    });
  }

  logger.error("Unhandled request error", {
    message: err?.message,
    stack: err?.stack,
    path: req?.path,
    method: req?.method,
    statusCode,
  });

  captureException(err, {
    path: req?.path,
    method: req?.method,
    statusCode,
  });

  return res.status(statusCode).json({
    success: false,
    message: "Error interno del servidor",
  });
};

module.exports = errorHandler;
