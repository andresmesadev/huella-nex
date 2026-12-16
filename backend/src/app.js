const express = require("express");
const cors = require("cors");
require("dotenv").config();

const { initSentry } = require("./lib/sentry");
initSentry();

const logger = require("./lib/logger");
const routes = require("./routes");
const webhookRoutes = require("./routes/webhook.routes");
const parseWebhookBody = require("./middleware/parseWebhookBody");
const {
  testRateLimit,
  dashboardRateLimit,
  dashboardProxyRateLimit,
  webhookRateLimit,
  publicRateLimit,
  publicApiRateLimit,
} = require("./middleware/rateLimit");

const errorHandler = require("./middlewares/error.middleware");
const { startReminderJob } = require("./jobs/reminder.job");
const { startEventDeliveryRetryJob } = require("./jobs/event-delivery-retry.job");
const { startOperationalAssistantEventsJob } = require("./jobs/operational-assistant-events.job");
const { startInboundMessageJob } = require("./jobs/inbound-message.job");
const { startAbandonedConversationJob } = require("./jobs/abandoned-conversation.job");
const { startAppointmentNoShowJob } = require("./jobs/appointment-no-show.job");
const { router: billingRouter, webhookHandler } = require("./routes/billing.routes");
const onboardingRoutes = require("./routes/onboarding.routes");

const app = express();

// Necesario para que express-rate-limit confíe en la IP real detrás de Nginx/proxy
app.set("trust proxy", 1);

const webhookRawParser = express.raw({ type: "application/json" });

const ALLOWED_ORIGINS = (process.env.FRONTEND_URL || "http://localhost:3001")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // Permitir requests sin origin (Postman, mobile apps, server-to-server)
      if (!origin || ALLOWED_ORIGINS.includes(origin)) {
        callback(null, true);
      } else {
        callback(Object.assign(new Error("Origen no permitido"), { statusCode: 403 }));
      }
    },
    credentials: true,
  })
);

// Rutas con raw body — deben ir ANTES de express.json()
app.use("/webhook", webhookRateLimit, webhookRawParser, parseWebhookBody, webhookRoutes);
app.use("/api/webhook", webhookRateLimit, webhookRawParser, parseWebhookBody, webhookRoutes);
// Stripe webhook: raw body requerido para verificar firma (stripe-signature)
app.post("/api/billing/webhook", webhookRawParser, webhookHandler);

app.use(express.json({ limit: "10mb" }));

app.use("/api/test", testRateLimit);

app.get("/", (req, res) => {
  res.send("Huella Nex funcionando 🚀");
});

const dashboardRoutes = require("./routes/dashboard.routes");

app.use("/api", routes);

const { resolveTenant } = require("./middleware/resolveTenant");
const { requireInternalToken } = require("./middleware/requireInternalToken");
const { apiKeyAuth } = require("./middleware/apiKeyAuth");
const publicApiRoutes = require("./routes/public-api.routes");
app.use("/api/dashboard", dashboardProxyRateLimit, resolveTenant, require('./middleware/provider-execution-scope').providerExecutionScope, dashboardRateLimit, dashboardRoutes);
app.use("/api/internal", publicRateLimit, requireInternalToken, require("./routes/staff-auth.routes"), require("./routes/social-auth.routes"));
app.use("/api/internal/operator-authority", publicRateLimit, requireInternalToken, require("./routes/operator-authority.routes"));
// Superficies públicas sin autenticación — rate limit obligatorio (hallazgo A5)
app.use("/api/billing", publicRateLimit, requireInternalToken, billingRouter);
app.use('/api/integrations', publicRateLimit, requireInternalToken, require('./routes/integrations.routes'));
app.use("/api/onboarding", publicRateLimit, onboardingRoutes);
app.use("/api/public", publicApiRateLimit, apiKeyAuth, publicApiRoutes);

app.use(errorHandler);

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  logger.info("Servidor iniciado", { port: PORT, env: process.env.NODE_ENV || "development" });
  const { isWhatsAppEnabled } = require("./lib/whatsapp-runtime");
  if (isWhatsAppEnabled()) startReminderJob();
  startEventDeliveryRetryJob();
  startOperationalAssistantEventsJob();
  if (isWhatsAppEnabled()) {
    startInboundMessageJob();
    startAbandonedConversationJob();
  }
  startAppointmentNoShowJob();
});
