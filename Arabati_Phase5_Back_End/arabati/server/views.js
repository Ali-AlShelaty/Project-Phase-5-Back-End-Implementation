import { isPublic } from "../src/domain/rules.js";

const pick = (record, fields) =>
  Object.fromEntries(fields.filter((key) => Object.hasOwn(record, key)).map((key) => [key, record[key]]));

const accountFields = ["id", "name", "role", "status", "email", "mobile"];
const listingFields = [
  "id", "name", "vendorId", "category", "tagline", "description", "cities", "baseCity",
  "theme", "status", "suspended", "blockedDates", "photo", "menu", "packages",
];
const reviewFields = ["id", "cartId", "author", "rating", "text", "createdAt", "hidden"];

// Apply the same projection to the initial snapshot and to every mutation response.
export function viewState(state, userId) {
  const viewer = state.users.find((user) => user.id === userId && user.status === "Active");
  const admin = viewer?.role === "admin";
  const bookings = state.bookings.filter((booking) =>
    admin || (viewer && (booking.customerId === viewer.id || booking.vendorId === viewer.id)),
  );
  const counterpartIds = new Set();
  const contactIds = new Set();
  for (const booking of bookings) {
    if (!viewer || admin) continue;
    const other = viewer.id === booking.customerId ? booking.vendorId : booking.customerId;
    counterpartIds.add(other);
    if (["Accepted", "Completed"].includes(booking.status)) contactIds.add(other);
  }

  const publicVendors = new Set();
  const reserved = new Map();
  for (const booking of state.bookings) {
    if (booking.status !== "Accepted") continue;
    if (!reserved.has(booking.cartId)) reserved.set(booking.cartId, new Set());
    reserved.get(booking.cartId).add(booking.date);
  }

  const carts = [];
  for (const cart of state.carts) {
    const published = isPublic(state, cart);
    if (published) publicVendors.add(cart.vendorId);
    if (admin || cart.vendorId === viewer?.id) {
      carts.push(pick(cart, [...listingFields, "submittedAt", "rejectionReason"]));
    } else if (published) {
      const publicCart = pick(cart, listingFields);
      publicCart.blockedDates = [...new Set([...cart.blockedDates, ...(reserved.get(cart.id) || [])])];
      carts.push(publicCart);
    }
  }

  const users = [];
  for (const user of state.users) {
    if (admin || user.id === viewer?.id) {
      users.push(pick(user, accountFields));
    } else if (counterpartIds.has(user.id)) {
      const contact = pick(user, ["id", "name", "role", "status"]);
      if (contactIds.has(user.id) && user.status === "Active") contact.mobile = user.mobile;
      users.push(contact);
    } else if (publicVendors.has(user.id)) {
      users.push(pick(user, ["id", "role", "status"]));
    }
  }

  const visibleCarts = new Set(carts.map((cart) => cart.id));
  const reviews = [];
  for (const review of state.reviews) {
    if (admin || (viewer && review.customerId === viewer.id)) {
      reviews.push(pick(review, [...reviewFields, "bookingId", "customerId"]));
    } else if (!review.hidden && visibleCarts.has(review.cartId)) {
      reviews.push(pick(review, reviewFields));
    }
  }

  return {
    version: state.version,
    revision: state.revision,
    users,
    carts,
    bookings,
    reviews,
    notifications: state.notifications.filter((notice) => viewer && notice.userId === viewer.id),
    reports: state.reports.filter((report) => admin || (viewer && report.reporterId === viewer.id)),
    audit: admin ? state.audit : [],
  };
}
