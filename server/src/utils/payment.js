const crypto = require("node:crypto");
const Booking = require("../models/Booking");

const amountInPaise = (booking) => Math.round((booking.monthlyRent + booking.securityDeposit) * 100);

function validSignature(secret, data, signature) {
  if (!secret || typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = crypto.createHmac("sha256", secret).update(data).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

function matchesBooking(booking, payment) {
  return payment && payment.order_id === booking.razorpayOrderId &&
    payment.currency === "INR" && payment.amount === amountInPaise(booking) &&
    typeof payment.id === "string" && payment.id.length > 0;
}

// A captured payment is recorded once, even if checkout verification and a
// webhook arrive together. Refunds and a different payment ID are preserved.
async function recordCapturedPayment(booking, payment, signature) {
  const update = { paymentStatus: "paid", razorpayPaymentId: payment.id };
  if (signature) update.razorpaySignature = signature;
  const updated = await Booking.findOneAndUpdate({
    _id: booking._id,
    razorpayOrderId: payment.order_id,
    paymentStatus: { $in: ["pending", "failed"] },
  }, { $set: update }, { returnDocument: "after" });
  if (updated) return updated;
  const current = await Booking.findById(booking._id);
  return current?.paymentStatus === "paid" && current.razorpayPaymentId === payment.id ? current : null;
}

module.exports = { amountInPaise, validSignature, matchesBooking, recordCapturedPayment };
