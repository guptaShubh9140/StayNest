# StayNest 🏠

> A full-stack PG, hostel and co-living booking platform built with React, Node.js, Express.js and MongoDB.

StayNest is a full-stack property discovery and booking platform designed for students looking for PGs, hostels and co-living spaces.

The platform provides separate experiences for **Students, Property Owners and Administrators**, including property discovery, room management, booking workflows, notifications, property approval and Razorpay test-mode payments.

---

## ✨ Features

### 👨‍🎓 Student

- User registration and login
- JWT-based authentication
- Browse approved properties
- Search and filter properties (literal location search, available-room filter and validated rent/pagination)
- Save properties in a persistent browser shortlist and compare up to three stays side by side
- View actual property ratings and lowest room rent
- View detailed property information
- View rooms, rent, security deposit and availability
- Create property bookings
- View booking history
- Cancel bookings
- Track booking status
- Razorpay payment integration
- Track payment status
- Profile management
- Booking and payment notifications

### 🏠 Property Owner

- Owner authentication
- Owner dashboard
- Create properties
- Edit properties
- Delete properties
- Manage rooms and pricing
- Manage room availability
- View booking requests
- Confirm bookings
- Reject bookings with a reason
- Complete bookings
- View property approval status
- Receive booking notifications

### 🛡️ Administrator

- Admin dashboard
- Platform statistics
- User management
- Role management
- Property approval management
- Approve properties
- Reject properties with a reason
- Booking management
- View users, properties and bookings
- Protected admin routes

---

## 💳 Payment

StayNest integrates **Razorpay Test Mode** for the booking payment workflow.

Payment flow:

```text
Confirmed Booking
       ↓
     Pay Now
       ↓
Create Razorpay Order
       ↓
Razorpay Checkout
       ↓
Test Payment
       ↓
Payment Verification
       ↓
Payment Status Updated
```

Confirmation reserves one available room in a MongoDB transaction. Pending requests do not occupy a room. Cancelling an unpaid booking before a payment order is created or completing a paid stay releases the reservation exactly once. After a payment order has been created, cancellation requires manual support and any applicable refund.

## Running locally

1. Copy `server/.env.example` to `server/.env` and set your MongoDB connection string, JWT secret, Razorpay test credentials and webhook signing secret. MongoDB must be a replica set (MongoDB Atlas is supported) for booking inventory transactions.
2. In `server`, run `npm ci` followed by `npm run dev`.
3. In `client`, copy `.env.example` to `.env`, set `VITE_API_URL` to your API, then run `npm ci` and `npm run dev`.

For the Razorpay test-mode gateway, configure the webhook to send `payment.captured` and `payment.failed` events to `/api/v1/webhooks/razorpay` over a reachable HTTPS URL. Use the same webhook signing secret in the server's environment. Payment verification checks the provider's captured status, currency, order ID and amount.

Generate a separate random webhook signing secret (for example, 32 random bytes encoded as hexadecimal) and save it as `RAZORPAY_WEBHOOK_SECRET` in the ignored server `.env`. In Razorpay Test Mode, open Account & Settings → Webhooks and create the HTTPS endpoint with that same secret, selecting the two payment events above. For temporary local testing, expose only the webhook route through an HTTPS tunnel and disable the temporary Razorpay subscription when finished. Keep the signing secret and API key secret outside Git. When deploying, register the stable HTTPS backend URL and set the signing secret in the deployment's secret configuration.

StayNest also reconciles the gateway's payment attempts after checkout failure or dismissal and before reusing an existing order. This records failed attempts, recovers a captured payment when the browser callback or webhook was missed, and avoids another checkout while a payment is authorized and awaiting capture. Configure webhooks for automatic updates when students leave the application.

## Tests

Run `npm test` from `server` for the regression suite. To include the full booking/payment API integration tests, set `MONGO_TEST_URI` to a dedicated MongoDB replica-set URI before running the command. The integration test uses a uniquely named temporary database and a simulated Razorpay SDK, so it never creates external payment orders or uses real payment credentials.

Run `npm run lint` and `npm run build` from `client` to check the frontend code and verify the production build. GitHub Actions runs the integration tests with a temporary MongoDB replica set and checks the React client for pull requests and pushes to `main`.

## Deployment

The repository root contains a multi-stage Dockerfile that builds the React frontend and serves it alongside the Express API. Deploy it on a Docker-compatible host and expose the service's `PORT` (8080 by default). The frontend uses the same origin for `/api/v1`; direct links such as `/properties` and `/bookings` work through the production SPA fallback.

For Render, the included `render.yaml` Blueprint provisions one Docker web service with a generated JWT secret and prompts for the external service credentials. Use MongoDB Atlas for persistent storage, and allow the Render service's outbound IP ranges in the Atlas project's network access list. The Blueprint defaults to the free Singapore instance for a demonstration deployment; free instances can sleep while idle, so use an always-on instance when dependable webhook delivery and production availability are required.

For a split deployment using the existing Render API service, `render.frontend.yaml` configures the static React frontend with the API's HTTPS URL and a catch-all SPA rewrite for direct navigation. Keep database and Razorpay secrets on the API service only.

Configure the runtime's secret variables `MONGO_URI`, `JWT_SECRET`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET`. Use a persistent, authenticated MongoDB replica set. Set the HTTP health check to `/api/v1/health`. After the HTTPS domain is available, register `https://<your-domain>/api/v1/webhooks/razorpay` in Razorpay Test Mode with the same signing secret and the `payment.failed` and `payment.captured` events.

To create the first administrator, run `npm run bootstrap:admin` from `server` inside a trusted runtime with `MONGO_URI`, `STAYNEST_ADMIN_EMAIL` and `STAYNEST_ADMIN_PASSWORD` set as secrets. Set a unique email and strong password; the script does not change an existing account's role or password. Remove the bootstrap password variable after use. Regular public registration creates student accounts, and administrators can assign owner roles through the admin dashboard.
