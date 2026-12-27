const Booking = require("../models/Booking");
const { validSignature, matchesBooking, recordCapturedPayment } = require("../utils/payment");

async function handleRazorpayWebhook(req, res) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return res.status(503).json({ success: false, message: "Webhook secret not configured" });
  if (!Buffer.isBuffer(req.body) || !validSignature(secret, req.body, req.headers["x-razorpay-signature"])) {
    return res.status(400).json({ success: false, message: "Invalid webhook signature" });
  }
  let event;
  try {
    event = JSON.parse(req.body.toString());
  } catch {
    return res.status(400).json({ success: false, message: "Invalid webhook body" });
  }

  try {
    if (["payment.captured", "payment.failed"].includes(event.event)) {
      const payment = event.payload?.payment?.entity;
      if (!payment?.id || !payment.order_id) return res.status(400).json({ success: false, message: "Payment identifiers missing" });
      const booking = await Booking.findOne({ razorpayOrderId: payment.order_id });
      if (!booking) return res.status(200).json({ success: true, message: "Webhook received" });
      if (!matchesBooking(booking, payment)) return res.status(400).json({ success: false, message: "Payment does not match booking" });
      if (event.event === "payment.captured" && payment.status === "captured") {
        await recordCapturedPayment(booking, payment);
      } else if (event.event === "payment.failed" && payment.status === "failed") {
        await Booking.updateOne({ _id: booking._id, razorpayOrderId: payment.order_id, paymentStatus: "pending" }, { $set: { paymentStatus: "failed" } });
      }
    }
    return res.status(200).json({ success: true, message: "Webhook processed successfully" });
  } catch (error) {
    console.error("Razorpay webhook error:", error);
    return res.status(500).json({ success: false, message: "Webhook processing failed" });
  }
}

module.exports = { handleRazorpayWebhook };
