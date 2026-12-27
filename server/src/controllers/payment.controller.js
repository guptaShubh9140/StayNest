const Razorpay = require("razorpay");
const mongoose = require("mongoose");
const crypto = require("crypto");
const Booking = require("../models/Booking");
const { amountInPaise, validSignature, matchesBooking, recordCapturedPayment } = require("../utils/payment");

function gateway() {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;
  return key_id && key_secret ? new Razorpay({ key_id, key_secret }) : null;
}

const failure = (res, status, message) => res.status(status).json({ success: false, message });

function orderResponse(res, booking, status) {
  return res.status(status).json({
    success: true,
    message: status === 201 ? "Razorpay order created successfully" : "Razorpay order already exists",
    order: {
      id: booking.razorpayOrderId,
      amount: amountInPaise(booking),
      currency: "INR",
      receipt: "staynest_" + booking._id,
    },
    bookingId: booking._id,
    keyId: process.env.RAZORPAY_KEY_ID,
    paymentStatus: booking.paymentStatus,
  });
}

class PaymentSyncError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Read the gateway's own order attempts. Checkout events alone cannot prove
// payment state, and a browser may close before a verification callback runs.
async function reconcileOrder(client, booking) {
  if (!booking.razorpayOrderId || ["paid", "refunded"].includes(booking.paymentStatus)) {
    return { booking, processing: false };
  }
  let attempts;
  try {
    const response = await client.orders.fetchPayments(booking.razorpayOrderId);
    if (!Array.isArray(response.items)) throw new Error("Invalid order payment response");
    attempts = response.items;
  } catch (error) {
    console.error("Razorpay order reconciliation failed:", error.message || error.code);
    throw new PaymentSyncError(502, "Unable to check the payment gateway. Please try again shortly.");
  }
  if (attempts.some((payment) => ["captured", "authorized", "refunded"].includes(payment.status) && !matchesBooking(booking, payment))) {
    throw new PaymentSyncError(409, "A gateway payment does not match this booking. Contact support.");
  }
  const validAttempts = attempts.filter((payment) => matchesBooking(booking, payment));
  const captured = validAttempts.find((payment) => payment.status === "captured");
  if (captured) {
    const recorded = await recordCapturedPayment(booking, captured);
    if (!recorded) throw new PaymentSyncError(409, "Payment state has changed. Please refresh your booking");
    return { booking: recorded, processing: false };
  }
  if (validAttempts.some((payment) => payment.status === "refunded")) {
    throw new PaymentSyncError(409, "This order has been refunded. Contact support before retrying.");
  }
  const processing = validAttempts.some((payment) => payment.status === "authorized");
  if (!processing && validAttempts.some((payment) => payment.status === "failed")) {
    await Booking.updateOne({ _id: booking._id, razorpayOrderId: booking.razorpayOrderId, paymentStatus: "pending" }, { $set: { paymentStatus: "failed" } });
  }
  const current = await Booking.findById(booking._id);
  return { booking: current, processing: processing && ["pending", "failed"].includes(current.paymentStatus) };
}

function paymentStateResponse(res, { booking, processing }) {
  return res.status(200).json({
    success: true,
    bookingId: booking._id,
    razorpayOrderId: booking.razorpayOrderId,
    paymentStatus: booking.paymentStatus,
    processing,
  });
}

async function reuseOrder(res, client, booking) {
  const result = await reconcileOrder(client, booking);
  if (result.processing || !["pending", "failed"].includes(result.booking.paymentStatus)) {
    return paymentStateResponse(res, result);
  }
  return orderResponse(res, result.booking, 200);
}

async function syncRazorpayPayment(req, res) {
  if (req.user.role !== "student") return failure(res, 403, "Only students can check their payments");
  const { bookingId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(bookingId)) return failure(res, 400, "Invalid booking ID");
  try {
    const booking = await Booking.findOne({ _id: bookingId, student: req.user.userId });
    if (!booking) return failure(res, 404, "Booking not found");
    const client = gateway();
    if (!client) return failure(res, 503, "Payment gateway is not configured");
    return paymentStateResponse(res, await reconcileOrder(client, booking));
  } catch (error) {
    if (error instanceof PaymentSyncError) return failure(res, error.status, error.message);
    console.error("Sync payment error:", error);
    return failure(res, 500, "Failed to check payment status");
  }
}

async function createRazorpayOrder(req, res) {
  const { bookingId } = req.params;
  if (req.user.role !== "student") return failure(res, 403, "Only students can create payment orders");
  if (!mongoose.Types.ObjectId.isValid(bookingId)) return failure(res, 400, "Invalid booking ID");

  const query = { _id: bookingId, student: req.user.userId };
  const lockId = crypto.randomUUID();
  let locked = false;
  try {
    const booking = await Booking.findOne(query);
    if (!booking) return failure(res, 404, "Booking not found");
    if (booking.status !== "confirmed") return failure(res, 400, "Payment can only be made for confirmed bookings");
    if (booking.paymentStatus === "paid") return paymentStateResponse(res, { booking, processing: false });
    if (!["pending", "failed"].includes(booking.paymentStatus)) return failure(res, 400, "This booking is no longer payable");
    const amount = amountInPaise(booking);
    if (!Number.isSafeInteger(amount) || amount <= 0) return failure(res, 400, "Invalid booking payment amount");

    const client = gateway();
    if (!client) return failure(res, 503, "Payment gateway is not configured");
    if (booking.razorpayOrderId) return await reuseOrder(res, client, booking);

    const now = new Date();
    const claimed = await Booking.findOneAndUpdate({
      ...query,
      status: "confirmed",
      paymentStatus: { $in: ["pending", "failed"] },
      razorpayOrderId: { $in: ["", null] },
      $or: [
        { paymentOrderLockUntil: null },
        { paymentOrderLockUntil: { $lte: now } },
      ],
    }, {
      $set: { paymentOrderLockId: lockId, paymentOrderLockUntil: new Date(now.getTime() + 120000) },
    }, { returnDocument: "after" });
    if (!claimed) {
      const latest = await Booking.findOne(query);
      if (latest?.status === "confirmed" && ["pending", "failed"].includes(latest.paymentStatus) && latest.razorpayOrderId) return await reuseOrder(res, client, latest);
      return failure(res, 409, "A payment request is already in progress or this booking is no longer payable");
    }
    locked = true;

    let order;
    try {
      order = await client.orders.create({
        amount,
        currency: "INR",
        receipt: "staynest_" + booking._id,
        notes: { bookingId: booking._id.toString(), studentId: req.user.userId, propertyId: booking.property.toString() },
      });
    } catch (error) {
      console.error("Razorpay order request failed:", error.message || error.code);
      await Booking.updateOne({ ...query, paymentOrderLockId: lockId }, { $unset: { paymentOrderLockId: 1, paymentOrderLockUntil: 1 } });
      locked = false;
      return failure(res, 502, "Unable to create payment order. Please try again.");
    }
    if (!order?.id || order.amount !== amount || order.currency !== "INR") {
      return failure(res, 502, "Payment gateway returned an invalid order");
    }
    const saved = await Booking.findOneAndUpdate({
      ...query,
      status: "confirmed",
      paymentOrderLockId: lockId,
    }, {
      $set: { razorpayOrderId: order.id },
      $unset: { paymentOrderLockId: 1, paymentOrderLockUntil: 1 },
    }, { returnDocument: "after" });
    if (!saved) return failure(res, 409, "Booking changed while payment was being prepared. Please refresh.");
    locked = false;
    return orderResponse(res, saved, 201);
  } catch (error) {
    if (error instanceof PaymentSyncError) return failure(res, error.status, error.message);
    console.error("Create payment order error:", error);
    return failure(res, 500, "Failed to create payment order");
  } finally {
    if (locked) {
      try {
        await Booking.updateOne({ ...query, paymentOrderLockId: lockId }, { $unset: { paymentOrderLockId: 1, paymentOrderLockUntil: 1 } });
      } catch (error) {
        console.error("Could not release payment order lock:", error.message);
      }
    }
  }
}

async function verifyRazorpayPayment(req, res) {
  if (req.user.role !== "student") return failure(res, 403, "Only students can verify their payments");
  const { bookingId, razorpay_payment_id: paymentId, razorpay_order_id: orderId, razorpay_signature: signature } = req.body || {};
  if (![bookingId, paymentId, orderId, signature].every((value) => typeof value === "string" && value.length)) {
    return failure(res, 400, "Payment verification details are required");
  }
  if (!mongoose.Types.ObjectId.isValid(bookingId)) return failure(res, 400, "Invalid booking ID");

  try {
    const booking = await Booking.findOne({ _id: bookingId, student: req.user.userId });
    if (!booking) return failure(res, 404, "Booking not found");
    if (!booking.razorpayOrderId || booking.razorpayOrderId !== orderId) return failure(res, 400, "Razorpay order ID does not match");
    const client = gateway();
    if (!client) return failure(res, 503, "Payment gateway is not configured");
    if (!validSignature(process.env.RAZORPAY_KEY_SECRET, orderId + "|" + paymentId, signature)) {
      return failure(res, 400, "Invalid payment signature");
    }
    if (booking.paymentStatus === "paid") {
      if (booking.razorpayPaymentId !== paymentId) return failure(res, 409, "Another payment was already recorded");
      return res.status(200).json({ success: true, message: "Payment already verified", bookingId, paymentStatus: "paid", paymentId });
    }
    if (booking.paymentStatus === "refunded") return failure(res, 409, "This booking payment has been refunded");

    let payment;
    try {
      payment = await client.payments.fetch(paymentId);
    } catch (error) {
      console.error("Razorpay payment fetch failed:", error.message || error.code);
      return failure(res, 502, "Unable to confirm payment with the gateway. Please retry.");
    }
    if (!matchesBooking(booking, payment) || payment.id !== paymentId) return failure(res, 400, "Payment amount, currency or order does not match the booking");
    if (payment.status !== "captured") return failure(res, 409, "Payment is awaiting capture. Check your booking again shortly");
    const recorded = await recordCapturedPayment(booking, payment, signature);
    if (!recorded) return failure(res, 409, "Payment state has changed. Please refresh your booking");
    return res.status(200).json({
      success: true, message: "Payment verified successfully", bookingId, paymentStatus: recorded.paymentStatus, paymentId: recorded.razorpayPaymentId,
    });
  } catch (error) {
    console.error("Verify payment error:", error);
    return failure(res, 500, "Failed to verify payment");
  }
}

module.exports = { createRazorpayOrder, verifyRazorpayPayment, syncRazorpayPayment };
