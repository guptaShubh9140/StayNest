const mongoose = require("mongoose");

const Booking = require("../models/Booking");
const Property = require("../models/Property");

const createBooking = async (req, res) => {
  try {
    const {
      propertyId,
      roomId,
      startDate,
      endDate,
      stayDuration = "open-ended",
    } = req.body || {};

    // 1. Make sure user is authenticated
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    // Get student ID from authenticated user
    const studentId = req.user._id || req.user.id || req.user.userId;

    if (!studentId) {
      console.error("Authenticated user does not contain an ID:", req.user);

      return res.status(401).json({
        success: false,
        message: "Invalid authentication user",
      });
    }

    // 2. Only students can create bookings
    if (req.user.role !== "student") {
      return res.status(403).json({
        success: false,
        message: "Only students can create bookings",
      });
    }

    // 3. Validate required fields
    if (!propertyId || !roomId || !startDate) {
      return res.status(400).json({
        success: false,
        message: "propertyId, roomId and startDate are required",
      });
    }

    // 4. Validate stay duration
    const allowedStayDurations = ["1", "3", "6", "12", "open-ended"];

    if (!allowedStayDurations.includes(stayDuration)) {
      return res.status(400).json({
        success: false,
        message: "Invalid stay duration",
      });
    }

    // 5. Validate MongoDB IDs
    if (
      !mongoose.Types.ObjectId.isValid(propertyId) ||
      !mongoose.Types.ObjectId.isValid(roomId) ||
      !mongoose.Types.ObjectId.isValid(studentId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid propertyId, roomId or studentId",
      });
    }

    // 6. Validate start date
    const bookingStart = typeof startDate === "string" ? new Date(startDate) : new Date(NaN);

    if (Number.isNaN(bookingStart.getTime())) {
      return res.status(400).json({
        success: false,
        message: "Invalid startDate",
      });
    }

    // Date-only input must round-trip without rolling over invalid days.
    if (/^\d{4}-\d{2}-\d{2}$/.test(startDate) && bookingStart.toISOString().slice(0, 10) !== startDate) {
      return res.status(400).json({ success: false, message: "Invalid startDate" });
    }
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    if (bookingStart < today) return res.status(400).json({ success: false, message: "Start date cannot be in the past" });

    // 7. Calculate end date
    let bookingEnd = null;

    if (stayDuration === "open-ended") {
      // User selected "I will decide later"
      bookingEnd = null;
    } else {
      const durationMonths = {
        1: 1,
        3: 3,
        6: 6,
        12: 12,
      };

      const months = durationMonths[stayDuration];

      bookingEnd = new Date(bookingStart);

      const originalDay = bookingEnd.getUTCDate();

      bookingEnd.setUTCMonth(bookingEnd.getUTCMonth() + months);

      // Handle dates such as Jan 31 + 1 month
      if (bookingEnd.getUTCDate() !== originalDay) {
        bookingEnd.setUTCDate(0);
      }
    }

    // 8. If frontend explicitly sends endDate,
    // validate it for open-ended/future compatibility.
    if (endDate && stayDuration === "open-ended") {
      const providedEndDate = typeof endDate === "string" ? new Date(endDate) : new Date(NaN);

      if (Number.isNaN(providedEndDate.getTime())) {
        return res.status(400).json({
          success: false,
          message: "Invalid endDate",
        });
      }

      if (providedEndDate <= bookingStart) {
        return res.status(400).json({
          success: false,
          message: "endDate must be after startDate",
        });
      }

      bookingEnd = providedEndDate;
    }

    // 9. Find approved and active property
    const property = await Property.findOne({
      _id: propertyId,
      approvalStatus: "approved",
      isApproved: true,
      isActive: true,
    });

    if (!property) {
      return res.status(404).json({
        success: false,
        message: "Property not found or not available",
      });
    }

    // 10. Find selected room
    const room = property.rooms.id(roomId);

    if (!room) {
      return res.status(404).json({
        success: false,
        message: "Room not found in this property",
      });
    }

    // 11. Check room availability
    if (room.availableRooms === undefined || room.availableRooms <= 0) {
      return res.status(400).json({
        success: false,
        message: "No rooms are currently available",
      });
    }

    // 12. Check existing active booking
    const existingBooking = await Booking.findOne({
      student: studentId,
      property: propertyId,
      room: roomId,
      status: {
        $in: ["pending", "confirmed"],
      },
    });

    if (existingBooking) {
      return res.status(409).json({
        success: false,
        message: "You already have an active booking for this room",
      });
    }

    // 13. Create booking
    const booking = await Booking.create({
      student: studentId,
      property: property._id,
      room: room._id,

      startDate: bookingStart,
      endDate: bookingEnd,
      stayDuration,

      // Price snapshot
      monthlyRent: room.monthlyRent,
      securityDeposit: room.securityDeposit,

      status: "pending",
      paymentStatus: "pending",
      activeRequestKey: [studentId, property._id, room._id].join(":"),
    });

    // 14. Return successful response
    return res.status(201).json({
      success: true,
      message: "Booking created successfully",
      booking: { ...booking.toObject(), activeRequestKey: undefined },
    });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ success: false, message: "You already have an active booking for this room" });
    console.error("Create booking error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to create booking",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

const getOwnerBookings = async (req, res) => {
  try {

    // Get owner ID from authenticated user
    const ownerId = req.user._id || req.user.id || req.user.userId;


    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: "Owner ID not found in authentication",
      });
    }

    // Find properties owned by this owner
    const properties = await Property.find({
      owner: ownerId,
    }).select("_id name");


    if (!properties.length) {
      return res.status(200).json({
        success: true,
        message: "No properties found for this owner",
        bookings: [],
      });
    }

    // Get property IDs
    const propertyIds = properties.map((property) => property._id);

    // Find bookings for owner's properties
    const bookings = await Booking.find({
      property: { $in: propertyIds },
    })
      .populate("student", "name email")
      .populate("property", "name")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: bookings.length,
      bookings,
    });
  } catch (error) {
    console.error("Get owner bookings error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch owner bookings",
    });
  }
};

const getAdminBookings = async (req, res) => {
  try {
    // Make sure user is authenticated
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    // Only admins can access all bookings
    if (req.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Only admins can view all bookings",
      });
    }

    // Get all bookings
    const bookings = await Booking.find({})
      .populate("student", "name email")
      .populate("property", "name propertyType owner")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: bookings.length,
      bookings,
    });
  } catch (error) {
    console.error("Get admin bookings error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch all bookings",
    });
  }
};

// State changes that affect capacity must commit together. MongoDB retries
// write conflicts, so simultaneous confirmations cannot oversell a room.
class BookingConflict extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function changeBooking(req, res, action) {
  const { id } = req.params;
  const isCancellation = action === "cancel";
  const userId = req.user.userId;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ success: false, message: "Invalid booking ID" });
  }
  if (isCancellation ? req.user.role !== "student" : !["owner", "admin"].includes(req.user.role)) {
    return res.status(403).json({ success: false, message: "You cannot perform this booking action" });
  }
  const reason = req.body?.reason;
  if (action === "reject" && (typeof reason !== "string" || !reason.trim())) {
    return res.status(400).json({ success: false, message: "Rejection reason is required" });
  }

  try {
    const booking = await mongoose.connection.transaction(async (session) => {
      const query = isCancellation ? { _id: id, student: userId } : { _id: id };
      const current = await Booking.findOne(query).select("+activeRequestKey +paymentOrderLockUntil").session(session);
      if (!current) throw new BookingConflict(404, "Booking not found");

      const property = await Property.findById(current.property).session(session);
      if (req.user.role === "owner" && (!property || property.owner.toString() !== userId)) {
        throw new BookingConflict(403, "You are not the owner of this property");
      }

      const allowedStatuses = {
        confirm: ["pending"],
        reject: ["pending"],
        cancel: ["pending", "confirmed"],
        complete: ["confirmed"],
      };
      if (!allowedStatuses[action].includes(current.status)) {
        throw new BookingConflict(400, "Booking action is unavailable because its current status is " + current.status);
      }

      if (action === "cancel" && (current.paymentStatus === "paid" || current.razorpayOrderId || current.paymentOrderLockUntil > new Date())) {
        throw new BookingConflict(409, "Payment has started. Contact support to arrange a cancellation or refund.");
      }
      if (action === "complete" && current.monthlyRent + current.securityDeposit > 0 && current.paymentStatus !== "paid") {
        throw new BookingConflict(409, "Payment must be completed before completing this booking");
      }

      const room = property?.rooms.id(current.room);
      if (action === "confirm") {
        if (!property || property.approvalStatus !== "approved" || !property.isApproved || !property.isActive || !room || room.availableRooms <= 0) {
          throw new BookingConflict(409, "The selected room is no longer available");
        }
        room.availableRooms -= 1;
        current.inventoryReserved = true;
        await property.save({ session });
      }

      if (["cancel", "complete"].includes(action) && current.inventoryReserved) {
        if (room) {
          room.availableRooms = Math.min(room.totalRooms, room.availableRooms + 1);
          await property.save({ session });
        }
        current.inventoryReserved = false;
      }

      const statuses = { confirm: "confirmed", reject: "rejected", cancel: "cancelled", complete: "completed" };
      current.status = statuses[action];
      if (action === "reject") current.rejectionReason = reason.trim();
      if (action !== "confirm") current.activeRequestKey = undefined;
      await current.save({ session });

      // Internal coordination fields should never be returned to the client.
      const result = current.toObject();
      delete result.activeRequestKey;
      delete result.paymentOrderLockUntil;
      return result;
    });
    return res.status(200).json({
      success: true,
      message: "Booking " + booking.status + " successfully",
      booking,
    });
  } catch (error) {
    if (error instanceof BookingConflict) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error("Booking action error:", error);
    return res.status(500).json({ success: false, message: "Failed to update booking" });
  }
}

const confirmBooking = (req, res) => changeBooking(req, res, "confirm");
const rejectBooking = (req, res) => changeBooking(req, res, "reject");
const completeBooking = (req, res) => changeBooking(req, res, "complete");
const cancelBooking = (req, res) => changeBooking(req, res, "cancel");

const getMyBookings = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    if (req.user.role !== "student") {
      return res.status(403).json({
        success: false,
        message: "Only students can view their bookings",
      });
    }

    const studentId = req.user._id || req.user.id || req.user.userId;

    const bookings = await Booking.find({
      student: studentId,
    })
      .populate("property", "name propertyType address images")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: bookings.length,
      bookings,
    });
  } catch (error) {
    console.error("Get my bookings error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch bookings",
    });
  }
};

const getBookingById = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    if (req.user.role !== "student") {
      return res.status(403).json({
        success: false,
        message: "Only students can view bookings",
      });
    }

    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const studentId = req.user._id || req.user.id || req.user.userId;

    const booking = await Booking.findOne({
      _id: id,
      student: studentId,
    })
      .populate("property", "name propertyType address images amenities")
      .populate("student", "name email")
      .lean();

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    return res.status(200).json({
      success: true,
      booking,
    });
  } catch (error) {
    console.error("Get booking details error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch booking details",
    });
  }
};

module.exports = {
  createBooking,
  getOwnerBookings,
  getAdminBookings,
  confirmBooking,
  rejectBooking,
  completeBooking,
  getMyBookings,
  getBookingById,
  cancelBooking,
};
