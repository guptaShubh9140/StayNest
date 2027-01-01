const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("production API-only deployment serves root health and JSON 404s", async (t) => {
  process.env.NODE_ENV = "production";
  const clientIndex = path.resolve(__dirname, "../../client/dist/index.html");
  const existsSync = fs.existsSync;
  const hasClient = t.mock.method(fs, "existsSync", (file) => file !== clientIndex && existsSync(file));
  const app = require("../src/app");
  hasClient.mock.restore();

  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;

  const root = await fetch(url + "/");
  const health = await fetch(url + "/api/v1/health");
  assert.equal(root.status, 200);
  assert.equal(health.status, 200);
  assert.deepEqual(await root.json(), await health.json());

  for (const route of ["/properties", "/api/v1/missing"]) {
    const response = await fetch(url + route);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { success: false, message: "Endpoint not found" });
  }
});
