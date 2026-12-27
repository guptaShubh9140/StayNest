const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Razorpay = require("razorpay");

const testUri = process.env.MONGO_TEST_URI;

test("booking and payment API lifecycle", { skip: !testUri && "Set MONGO_TEST_URI to a test replica set" }, async (t) => {
  process.env.JWT_SECRET = "staynest-integration-jwt";
  process.env.RAZORPAY_KEY_ID = "rzp_test_integration";
  process.env.RAZORPAY_KEY_SECRET = "integration-checkout-secret";
  process.env.RAZORPAY_WEBHOOK_SECRET = "integration-webhook-secret";

  const orders = new Map();
  const payments = new Map();
  let createCount = 0;
  let failNextOrder = false;
  t.mock.method(Razorpay.prototype, "addResources", function () {
    this.orders = {
      fetchPayments: async (id) => ({ items: [...payments.values()].filter((payment) => payment.order_id === id) }),
      create: async (data) => {
        if (failNextOrder) {
          failNextOrder = false;
          throw new Error("Simulated gateway failure");
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
        const order = { ...data, id: `order_test_${++createCount}` };
        orders.set(order.id, order);
        return order;
      },
    };
    this.payments = {
      fetch: async (id) => {
        if (!payments.has(id)) throw new Error("Unknown test payment");
        return payments.get(id);
      },
    };
  });

  const User = require("../src/models/User");
  const Property = require("../src/models/Property");
  const Booking = require("../src/models/Booking");
  const app = require("../src/app");
  const dbName = `staynest_test_${crypto.randomUUID().replaceAll("-", "")}`;
  await mongoose.connect(testUri, { dbName, serverSelectionTimeoutMS: 10000 });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Promise.all([User.init(), Property.init(), Booking.init()]);

  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;

  async function request(path, { token, method = "GET", body, headers = {} } = {}) {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined && { "Content-Type": "application/json" }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }

  async function call(status, path, options) {
    const result = await request(path, options);
    assert.equal(result.status, status, `${path}: ${JSON.stringify(result.data)}`);
    return result.data;
  }

  async function account(name, role = "student") {
    const email = `${name}@staynest.test`;
    const password = "test-password";
    const registration = await call(201, "/auth/register", { method: "POST", body: { name, email, password } });
    if (role !== "student") await User.updateOne({ _id: registration.user.id }, { role });
    const login = await call(200, "/auth/login", { method: "POST", body: { email: email.toUpperCase(), password } });
    assert.equal(login.user.role, role);
    return login.token;
  }

  const student = await account("student");
  const otherStudent = await account("other-student");
  const owner = await account("owner", "owner");
  const otherOwner = await account("other-owner", "owner");
  const admin = await account("admin", "admin");

  const created = await call(201, "/properties", {
    token: owner,
    method: "POST",
    body: {
      name: "Test PG", description: "Integration fixture", propertyType: "pg",
      address: { street: "Test street", area: "Test area", city: "Delhi", state: "Delhi", pincode: "110001" },
      rooms: [{ roomType: "single", totalRooms: 2, availableRooms: 1, monthlyRent: 5000, securityDeposit: 1000 }],
      amenities: ["WiFi"],
    },
  });
  const property = created.property._id;
  const room = created.property.rooms[0]._id;
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

  async function book(token = student, body = {}) {
    const response = await call(201, "/bookings", {
      token, method: "POST", body: { propertyId: property, roomId: room, startDate: tomorrow, stayDuration: "3", ...body },
    });
    return response.booking;
  }
  const action = (id, verb, token, status = 200, body) => call(status, `/bookings/${id}/${verb}`, { token, method: "PATCH", body });
  const order = (id, token = student, status = 201) => call(status, `/payments/create-order/${id}`, { token, method: "POST" });
  const verify = (body, token = student, status = 200) => call(status, "/payments/verify", { token, method: "POST", body });
  const availability = async () => (await Property.findById(property)).rooms.id(room).availableRooms;
  const signature = (secret, value) => crypto.createHmac("sha256", secret).update(value).digest("hex");
  function paymentFor(orderId, id, status = "captured", amount = 600000) {
    const payment = { id, order_id: orderId, status, currency: "INR", amount, captured: status === "captured" };
    payments.set(id, payment);
    return payment;
  }
  function checkout(id, payment) {
    return { bookingId: id, razorpay_payment_id: payment.id, razorpay_order_id: payment.order_id,
      razorpay_signature: signature(process.env.RAZORPAY_KEY_SECRET, `${payment.order_id}|${payment.id}`) };
  }
  async function webhook(payment, status = 200, valid = true) {
    const body = { event: "payment.captured", payload: { payment: { entity: payment } } };
    return call(status, "/webhooks/razorpay", { method: "POST", body, headers: {
      "x-razorpay-signature": valid ? signature(process.env.RAZORPAY_WEBHOOK_SECRET, JSON.stringify(body)) : "invalid",
    } });
  }

  await t.test("authentication, property approval and discovery", async () => {
    await call(200, "/health");
    await call(401, "/users/profile");
    await call(200, "/users/profile", { token: student });
    await call(200, "/users/profile", { token: student, method: "PUT", body: { name: "Updated student" } });
    assert.equal((await call(200, "/properties")).total, 0);
    await call(403, `/admin/properties/${property}/approve`, { token: student, method: "PATCH" });
    await call(200, `/admin/properties/${property}/approve`, { token: admin, method: "PATCH" });
    assert.equal((await call(200, "/properties?city=Delhi&available=true")).total, 1);
    assert.equal((await call(200, "/properties/owner", { token: owner })).properties.length, 1);
    await call(200, `/properties/${property}`);
  });

  await t.test("pending cancellation and rejection do not inflate inventory", async () => {
    const first = await book();
    assert.equal(await availability(), 1);
    await order(first._id, student, 400);
    await action(first._id, "cancel", student);
    assert.equal(await availability(), 1);
    const second = await book();
    await action(second._id, "reject", owner, 200, { reason: "No longer accepting requests" });
    assert.equal(await availability(), 1);
  });

  await t.test("invalid and concurrent duplicate booking requests are rejected", async () => {
    const body = { propertyId: property, roomId: room, startDate: tomorrow, stayDuration: "1" };
    await call(400, "/bookings", { token: student, method: "POST", body: { ...body, startDate: "2000-01-01" } });
    await call(403, "/bookings", { token: owner, method: "POST", body });
    const results = await Promise.all([1, 2].map(() => request("/bookings", { token: student, method: "POST", body })));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    const booking = results.find((r) => r.status === 201).data.booking;
    await action(booking._id, "cancel", student);
    assert.equal(await availability(), 1);
  });

  await t.test("concurrent booking confirmation reserves exactly one room and validates ownership", async () => {
    const first = await book();
    const second = await book(otherStudent);
    await action(first._id, "confirm", otherOwner, 403);
    const results = await Promise.all([first, second].map((b) => request(`/bookings/${b._id}/confirm`, { token: owner, method: "PATCH" })));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await availability(), 0);
    const confirmed = results[0].status === 200 ? first : second;
    const pending = results[0].status === 200 ? second : first;
    const roomBody = { _id: room, roomType: "single", totalRooms: 2, availableRooms: 0, monthlyRent: 5000, securityDeposit: 1000 };
    const edited = await call(200, `/properties/${property}`, { token: owner, method: "PUT", body: { rooms: [roomBody] } });
    assert.equal(edited.property.rooms[0]._id, room);
    await call(409, `/properties/${property}`, { token: owner, method: "PUT", body: { rooms: [{ ...roomBody, availableRooms: 2 }] } });
    await call(409, `/properties/${property}`, { token: owner, method: "PUT", body: { rooms: [{ roomType: "double", totalRooms: 1, availableRooms: 1, monthlyRent: 5000 }] } });
    await call(409, `/properties/${property}`, { token: owner, method: "DELETE" });
    await action(confirmed._id, "cancel", confirmed === first ? student : otherStudent);
    assert.equal(await availability(), 1);
    await action(pending._id, "reject", owner, 200, { reason: "Test cleanup" });
  });

  await t.test("gateway failures, repeat orders, captured payment verification, cancellation and completion", async () => {
    const booking = await book();
    await action(booking._id, "confirm", owner);
    assert.equal(await availability(), 0);
    await order(booking._id, otherStudent, 404);
    await order(booking._id, owner, 403);
    await action(booking._id, "complete", owner, 409);
    failNextOrder = true;
    await order(booking._id, student, 502);
    const before = createCount;
    const requests = await Promise.all([1, 2].map(() => request(`/payments/create-order/${booking._id}`, { token: student, method: "POST" })));
    assert.equal(createCount, before + 1);
    assert.ok(requests.some((result) => result.status === 201));
    assert.ok(requests.every((result) => [200, 201, 409].includes(result.status)));
    const result = await order(booking._id, student, 200);
    assert.equal(result.order.amount, 600000);
    assert.equal(orders.get(result.order.id).currency, "INR");
    await action(booking._id, "cancel", student, 409);
    const payment = paymentFor(result.order.id, "pay_test_1", "authorized");
    const proof = checkout(booking._id, payment);
    await verify({ ...proof, razorpay_signature: "bad" }, student, 400);
    await verify(proof, student, 409);
    paymentFor(result.order.id, payment.id, "captured", 1);
    await verify(proof, student, 400);
    paymentFor(result.order.id, payment.id);
    await verify(proof, otherStudent, 404);
    assert.equal((await verify(proof)).paymentStatus, "paid");
    await verify({ ...proof, razorpay_signature: "bad" }, student, 400);
    await verify(proof);
    await webhook(payments.get(payment.id));
    await action(booking._id, "cancel", student, 409);
    await action(booking._id, "complete", owner);
    assert.equal(await availability(), 1);
    await action(booking._id, "complete", owner, 400);
    assert.equal(await availability(), 1);
    assert.equal((await call(200, `/bookings/${booking._id}`, { token: student })).booking.status, "completed");
    await call(404, `/bookings/${booking._id}`, { token: otherStudent });
  });

  await t.test("signed webhook validates the amount and handles duplicates", async () => {
    const booking = await book();
    await action(booking._id, "confirm", owner);
    const result = await order(booking._id);
    const payment = { id: "pay_webhook", order_id: result.order.id, status: "captured", currency: "INR", amount: 600000 };
    const signed = (body, code) => call(code, "/webhooks/razorpay", { method: "POST", body, headers: { "x-razorpay-signature": signature(process.env.RAZORPAY_WEBHOOK_SECRET, JSON.stringify(body)) } });
    await signed(null, 400);
    await webhook({ ...payment, order_id: null });
    await webhook({ ...payment, order_id: { $ne: null } }, 400);
    assert.equal((await Booking.findById(booking._id)).paymentStatus, "pending");
    const failedBody = { event: "payment.failed", payload: { payment: { entity: { ...payment, id: "pay_failed", status: "failed" } } } };
    await call(200, "/webhooks/razorpay", { method: "POST", body: failedBody, headers: { "x-razorpay-signature": signature(process.env.RAZORPAY_WEBHOOK_SECRET, JSON.stringify(failedBody)) } });
    assert.equal((await Booking.findById(booking._id)).paymentStatus, "failed");
    await webhook(payment, 400, false);
    await webhook({ ...payment, amount: 1 }, 400);
    assert.equal((await Booking.findById(booking._id)).paymentStatus, "failed");
    assert.equal((await order(booking._id, student, 200)).order.id, result.order.id);
    await webhook(payment);
    await call(200, "/webhooks/razorpay", { method: "POST", body: failedBody, headers: { "x-razorpay-signature": signature(process.env.RAZORPAY_WEBHOOK_SECRET, JSON.stringify(failedBody)) } });
    assert.equal((await Booking.findById(booking._id)).paymentStatus, "paid");
    await webhook(payment);
    assert.equal((await Booking.findById(booking._id)).razorpayPaymentId, payment.id);
    await action(booking._id, "complete", admin);
    await call(200, "/bookings/my-bookings", { token: student });
    await call(200, "/bookings/owner", { token: owner });
    await call(200, "/bookings/admin", { token: admin });
    await call(200, "/admin/stats", { token: admin });
    assert.equal(await availability(), 1);
  });

  await t.test("gateway status reconciliation records failed attempts, prevents duplicate payment and recovers capture without a webhook", async () => {
    const booking = await book();
    await action(booking._id, "confirm", owner);
    const result = await order(booking._id);
    const sync = (token = student, code = 200) => call(code, `/payments/sync/${booking._id}`, { token, method: "POST" });
    await sync(otherStudent, 404);
    await sync(owner, 403);
    const failed = paymentFor(result.order.id, "pay_sync_failed", "failed");
    assert.equal((await sync()).paymentStatus, "failed");
    assert.equal((await order(booking._id, student, 200)).order.id, result.order.id);
    const retry = paymentFor(result.order.id, "pay_sync_retry", "authorized");
    const processing = await order(booking._id, student, 200);
    assert.equal(processing.processing, true);
    assert.equal(processing.order, undefined);
    paymentFor(result.order.id, retry.id, "captured");
    const recovered = await order(booking._id, student, 200);
    assert.equal(recovered.paymentStatus, "paid");
    assert.equal(recovered.order, undefined);
    assert.equal((await Booking.findById(booking._id)).razorpayPaymentId, retry.id);
    assert.equal((await sync()).paymentStatus, "paid");
    assert.equal((await order(booking._id, student, 200)).paymentStatus, "paid");
    await webhook(failed, 200);
    assert.equal((await Booking.findById(booking._id)).paymentStatus, "paid");
    await action(booking._id, "complete", owner);
    assert.equal(await availability(), 1);
  });
});
