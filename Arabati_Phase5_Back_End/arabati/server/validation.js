import { CATEGORIES, CITIES, RuleError } from "../src/domain/rules.js";

// Shape checks run before the business rules so malformed JSON cannot reach
// string methods, price arithmetic, MongoDB, or the listing editor.
function invalid(field, message) {
  throw new RuleError(message, field ? { [field]: message } : {});
}
function object(value, field) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype)
    invalid(field, "A JSON object is required.");
}
const text = (limit) => (value, field) => {
  if (typeof value !== "string" || value.length > limit)
    invalid(field, `Enter text of at most ${limit} characters.`);
  return value;
};
const identifier = (value, field) => {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(value))
    invalid(field, "Enter a valid reference.");
  return value;
};
const boolean = (value, field) => {
  if (typeof value !== "boolean") invalid(field, "Choose yes or no.");
  return value;
};
const number = (value, field) => {
  if (typeof value !== "number" &&
      !(typeof value === "string" && /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)))
    invalid(field, "Enter a valid number.");
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || Math.abs(parsed) > Number.MAX_SAFE_INTEGER)
    invalid(field, "Enter a finite number in range.");
  return parsed;
};
const choice = (choices) => (value, field) => {
  if (!choices.includes(value)) invalid(field, "Choose one of the listed options.");
  return value;
};

function unique(values, field) {
  if (new Set(values).size !== values.length) invalid(field, "Remove duplicate entries.");
}
const list = (item, limit) => (value, field) => {
  if (!Array.isArray(value) || value.length > limit)
    invalid(field, `Enter a list of up to ${limit} items.`);
  return value.map((entry) => item(entry, field));
};

// A trailing '?' marks a field as optional. Copy only declared fields.
function parseObject(input, schema, parent = "", ignored = []) {
  object(input, parent);
  const result = {};
  const keys = new Set(ignored);
  for (const [key, parse] of Object.entries(schema)) {
    const optional = key.endsWith("?");
    const field = optional ? key.slice(0, -1) : key;
    keys.add(field);
    if (!Object.hasOwn(input, field)) {
      if (!optional) invalid(parent || field, `The ${field} field is required.`);
    } else {
      result[field] = parse(input[field], parent || field);
    }
  }
  for (const field of Object.keys(input)) {
    if (!keys.has(field)) invalid(parent, `Unexpected field: ${field.slice(0, 80)}.`);
  }
  return result;
}
const rowNumber = (value, field) => value === "" ? "" : number(value, field);
const menuItem = { id: identifier, name: text(80), price: rowNumber };
const packageItem = {
  ...menuItem, duration: rowNumber, capacity: rowNumber, "description?": text(500),
};
const rows = (schema) => (value, field) => {
  const parsed = list((row) => parseObject(row, schema, field), 200)(value, field);
  unique(parsed.map((r) => r.id), field);
  return parsed;
};
function photo(value, field) {
  if (value === null) return null;
  const maxBytes = 5 * 1024 * 1024;
  if (typeof value !== "string" || value.length > 32 + Math.ceil(maxBytes / 3) * 4)
    invalid(field, "Use a JPG or PNG image of at most 5 MB.");
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) invalid(field, "Use a JPG or PNG image.");
  const bytes = Buffer.from(match[2], "base64");
  const magic = Buffer.from(match[1] === "png" ? "89504e470d0a1a0a" : "ffd8ff", "hex");
  if (bytes.length > maxBytes || !bytes.subarray(0, magic.length).equals(magic))
    invalid(field, "Use a JPG or PNG image of at most 5 MB.");
  return value;
}
function listing(cart) {
  const parsed = parseObject(cart, {
    "name?": text(100), "tagline?": text(200), "description?": text(4000),
    "category?": choice(CATEGORIES), "baseCity?": choice(CITIES),
    "cities?": list(choice(CITIES), CITIES.length),
    "theme?": choice(["terracotta", "sage", "rose", "olive", "charcoal", "butter"]),
    "photo?": photo, "menu?": rows(menuItem), "packages?": rows(packageItem),
  }, "", [
    // The React editor sends a whole cart. These server-owned fields are ignored.
    "id", "vendorId", "status", "suspended", "blockedDates", "rejectionReason", "submittedAt",
  ]);
  if (parsed.cities) unique(parsed.cities, "cities");
  return parsed;
}
const email = text(254), password = text(1024), reason = text(1000);
const actions = {
  register: { name: text(100), email, mobile: text(32), role: choice(["customer", "vendor"]), password, terms: boolean },
  signIn: { email, password },
  requestReset: { email },
  resetPassword: { token: identifier, password, confirm: password },
  saveProfile: { name: text(100), mobile: text(32) },
  changePassword: { current: password, password, confirm: password },
  requestBooking: {
    cartId: identifier, packageId: identifier, date: text(10), time: text(5),
    city: choice(CITIES), venue: text(500), guests: number, duration: number,
    budget: number, terms: boolean, "notes?": text(1000),
  },
  decideBooking: { bookingId: identifier, status: choice(["Accepted", "Declined"]), "note?": reason },
  cancelBooking: { bookingId: identifier, reason },
  completeBooking: { bookingId: identifier, "status?": choice(["Completed"]), "note?": reason },
  review: { bookingId: identifier, rating: number, text: text(1000) },
  saveListing: { cart: listing, "submit?": boolean },
  blockDate: { date: text(10) },
  report: { cartId: identifier, targetType: choice(["listing", "review"]), "targetId?": identifier, reason, details: text(1000) },
  verifyListing: { cartId: identifier, status: choice(["Approved", "Rejected"]), "reason?": reason, "checks?": list(boolean, 3) },
  moderate: { targetType: choice(["user", "listing"]), targetId: identifier, action: choice(["restore", "suspend"]), reason },
  resolveReport: { reportId: identifier, action: choice(["hide", "suspend", "dismiss"]), reason },
  readNotifications: { "id?": identifier },
  signOut: {},
};

export function validatePayload(type, payload) {
  if (!Object.hasOwn(actions, type)) invalid("", "Unknown action.");
  return parseObject(payload, actions[type]);
}
