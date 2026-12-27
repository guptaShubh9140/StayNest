const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function validateSearch(query) {
  const fields = ["city", "area", "gender", "propertyType", "minRent", "maxRent", "amenities", "roomType", "page", "limit", "sort", "available"];
  for (const field of fields) {
    if (query[field] !== undefined && (typeof query[field] !== "string" || query[field].length > 500)) {
      return field + " must be a valid text value";
    }
  }
  for (const field of ["minRent", "maxRent"]) {
    if (query[field] && (!Number.isFinite(Number(query[field])) || Number(query[field]) < 0)) {
      return field + " must be a non-negative finite number";
    }
  }
  for (const field of ["page", "limit"]) {
    if (query[field] !== undefined && (!Number.isSafeInteger(Number(query[field])) || Number(query[field]) < 1)) {
      return field + " must be a positive integer";
    }
  }
  if (query.available !== undefined && !["", "true", "false"].includes(query.available)) return "available must be true or false";
  if (query.page && Number(query.page) > 10000) return "page cannot exceed 10000";
  return null;
}

module.exports = { escapeRegex, validateSearch };
