const express = require("express");

const {
  createRazorpayOrder,
  verifyRazorpayPayment,
  syncRazorpayPayment,
} = require("../controllers/payment.controller");

const protect = require("../middleware/auth.middleware");

const router = express.Router();

router.post(
  "/create-order/:bookingId",
  protect,
  createRazorpayOrder
);

router.post(
  "/verify",
  protect,
  verifyRazorpayPayment
);

router.post("/sync/:bookingId", protect, syncRazorpayPayment);

module.exports = router;
