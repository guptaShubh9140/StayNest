const express = require("express");
const cors = require("cors");
const fs = require("node:fs");
const path = require("node:path");

const authRoutes = require("./routes/auth.routes");
const userRoutes = require("./routes/user.routes");
const propertyRoutes = require("./routes/property.routes");
const adminRoutes = require("./routes/admin.routes");
const bookingRoutes = require("./routes/booking.routes");
const paymentRoutes = require("./routes/payment.routes");
const webhookRoutes = require("./routes/webhook.routes");

const app = express();
app.disable("x-powered-by");

app.use(cors());
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});


app.use(
  "/api/v1/webhooks",
  webhookRoutes
);

app.use(express.json());

const healthHandler = (req, res) => {
  res.status(200).json({
    success: true,
    message: "StayNest API is running",
  });
};

app.get("/api/v1/health", healthHandler);

app.use("/api/v1/auth", authRoutes);

app.use("/api/v1/users", userRoutes);

app.use("/api/v1/properties", propertyRoutes);

app.use("/api/v1/admin", adminRoutes);

app.use("/api/v1/bookings", bookingRoutes);

app.use("/api/v1/payments", paymentRoutes);

// Serve the compiled React client when it is included in the deployment.
// Keep unmatched API requests in the JSON 404 handler below.
if (process.env.NODE_ENV === "production") {
  const clientDist = path.resolve(__dirname, "../../client/dist");
  const clientIndex = path.join(clientDist, "index.html");
  if (fs.existsSync(clientIndex)) {
    app.use(express.static(clientDist));
    app.get(/^\/(?!api(?:\/|$)).*/i, (req, res) => {
      res.sendFile(clientIndex);
    });
  } else {
    // Split deployments serve the frontend separately, so the API root is a status endpoint.
    app.get("/", healthHandler);
  }
}

app.use((req, res) => {
  res.status(404).json({ success: false, message: "Endpoint not found" });
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.status === 400 || error.status === 413 ? error.status : 500;
  if (status === 500) console.error(error);
  return res.status(status).json({
    success: false,
    message: status === 400 ? "Invalid request body" : status === 413 ? "Request body too large" : "Internal server error",
  });
});

module.exports = app;
