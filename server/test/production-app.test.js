const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const builtClient = path.resolve(__dirname, "../../client/dist/index.html");

test("production server serves SPA routes and preserves API errors", { skip: !fs.existsSync(builtClient) && "Build the client before running this check" }, async (t) => {
  process.env.NODE_ENV = "production";
  const app = require("../src/app");
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  for (const route of ["/", "/properties", "/bookings"]) {
    const response = await fetch(url + route);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /StayNest/);
  }
  const health = await fetch(url + "/api/v1/health");
  assert.equal(health.status, 200);
  assert.equal((await health.json()).success, true);
  const missing = await fetch(url + "/api/v1/missing");
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).success, false);
});
