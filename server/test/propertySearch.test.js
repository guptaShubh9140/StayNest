const test = require("node:test");
const assert = require("node:assert/strict");
const { escapeRegex, validateSearch } = require("../src/utils/propertySearch");

test("search terms are treated as literal text", () => {
  const literal = "A+B (PG) [Delhi].*";
  const pattern = new RegExp("^" + escapeRegex(literal) + "$");
  assert.equal(pattern.test(literal), true);
  assert.equal(pattern.test("AAB PG Delhi"), false);
});

test("rejects invalid rent, duplicate parameters and unsafe pagination", () => {
  for (const query of [{ minRent: "-1" }, { maxRent: "Infinity" }, { city: ["a", "b"] }, { page: "1.5" }, { page: "10001" }, { limit: "0" }]) {
    assert.ok(validateSearch(query));
  }
  assert.equal(validateSearch({ city: "Delhi", minRent: "0", maxRent: "8000", page: "2", limit: "9" }), null);
});
