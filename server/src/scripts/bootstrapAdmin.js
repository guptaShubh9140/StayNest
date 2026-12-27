require("dotenv").config();
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const User = require("../models/User");

async function bootstrapAdmin() {
  const email = process.env.STAYNEST_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.STAYNEST_ADMIN_PASSWORD;
  const name = process.env.STAYNEST_ADMIN_NAME?.trim() || "StayNest Administrator";
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || password.length < 12 || Buffer.byteLength(password) > 72) {
    throw new Error("Set a valid STAYNEST_ADMIN_EMAIL and a 12–72 byte STAYNEST_ADMIN_PASSWORD before bootstrapping");
  }
  await mongoose.connect(process.env.MONGO_URI);
  try {
    await User.init();
    const existing = await User.findOne({ email });
    if (existing) {
      if (existing.role !== "admin") throw new Error("An account with that email already exists; select an unused email");
      console.log("Administrator already exists. No credentials were changed.");
      return;
    }
    await User.create({ name, email, role: "admin", password: await bcrypt.hash(password, 12) });
    console.log("StayNest administrator created successfully.");
  } finally {
    await mongoose.disconnect();
  }
}

bootstrapAdmin().catch((error) => {
  console.error("Administrator bootstrap failed:", error.message);
  process.exitCode = 1;
});
