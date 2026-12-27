const jwt = require("jsonwebtoken");
const User = require("../models/User");

const protect = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ success: false, message: "Authentication required" });
  }

  let decoded;
  try {
    decoded = jwt.verify(authHeader.split(" ")[1], process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    return res.status(401).json({ success: false, message: "Invalid or expired token" });
  }

  if (!decoded.userId || !/^[a-f0-9]{24}$/i.test(decoded.userId)) {
    return res.status(401).json({ success: false, message: "Invalid token" });
  }

  try {
    const user = await User.findById(decoded.userId).select("_id role").lean();
    if (!user) return res.status(401).json({ success: false, message: "Account no longer exists" });
    req.user = { ...decoded, userId: user._id.toString(), role: user.role };
    next();
  } catch (error) {
    next(error);
  }
};

module.exports = protect;
