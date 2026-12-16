jest.mock("dotenv", () => ({ config: jest.fn() }));
jest.mock("../../lib/sentry", () => ({
  initSentry: jest.fn(),
  captureException: jest.fn(),
}));
jest.mock("../../lib/logger", () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn() }));
jest.mock("../../lib/prisma", () => ({}));

const express = require("express");
const request = require("supertest");
const { captureException } = require("../../lib/sentry");
const errorHandler = require("../../middlewares/error.middleware");

let app;
beforeAll(() => {
  const original = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = "https://dashboard.fixture.invalid";
  const listen = jest.spyOn(express.application, "listen").mockImplementation(function () {
    app = this;
  });
  try {
    require("../../app");
  } finally {
    listen.mockRestore();
    if (original === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = original;
  }
});

test("rejects an unknown origin without reporting a server failure", async () => {
  const result = await request(app).post("/").set("Origin", "https://other.fixture.invalid").expect(403);
  expect(result.headers["access-control-allow-origin"]).toBeUndefined();
  expect(result.body).toEqual({ success: false, message: "Origen no permitido" });
  expect(captureException).not.toHaveBeenCalled();
});

test("an allowed origin gets 404 for POST / and invalid JSON gets 400", async () => {
  await request(app).post("/").set("Origin", "https://dashboard.fixture.invalid")
    .expect("Access-Control-Allow-Origin", "https://dashboard.fixture.invalid").expect(404);
  const result = await request(app).post("/").set("Content-Type", "application/json")
    .send('{"privateFixture":').expect(400);
  expect(result.body.message).toBe("El cuerpo de la solicitud no es JSON válido");
});

test("preserves server error status and reports the exception without exposing details", async () => {
  const service = express();
  const original = new Error("private fixture");
  original.status = 503;
  service.get("/", (_req, _res, next) => next(original));
  service.use(errorHandler);
  const result = await request(service).get("/").expect(503);
  expect(result.body.message).toBe("Error interno del servidor");
  expect(captureException).toHaveBeenCalledWith(original, expect.objectContaining({ statusCode: 503 }));
});
