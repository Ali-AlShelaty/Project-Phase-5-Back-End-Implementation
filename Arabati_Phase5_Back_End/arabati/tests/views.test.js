import { test } from "node:test";
import assert from "node:assert/strict";
import { createSeed } from "../src/data/seed.js";
import { unavailable } from "../src/domain/rules.js";
import { viewState } from "../server/views.js";

function example() {
  const state = createSeed();
  state.users[0].passwordHash = "test-hash";
  state.users[0].passwordSalt = "test-salt";
  state.reviews[0].hidden = true;
  state.audit.push({ action: "verified" });
  state.resetTokens.push({ token: "test-token" });
  return state;
}

test("discovery exposes reserved dates, visible reviews and public vendor stubs", () => {
  const state = example();
  const guest = viewState(state, null);
  assert.equal(guest.carts.length, 6);
  assert.ok(guest.users.every((user) => user.role === "vendor" && !user.email && !user.mobile));
  for (const list of ["bookings", "reports", "audit", "notifications"]) assert.deepEqual(guest[list], []);
  const accepted = state.bookings.find((booking) => booking.status === "Accepted");
  assert.ok(unavailable(guest, accepted.cartId, accepted.date));
  assert.ok(guest.reviews.every((review) => !review.hidden && !("bookingId" in review) && !("customerId" in review)));
});

test("a vendor sees their bookings, blocks, alerts and permitted customer contacts", () => {
  const state = example();
  const vendor = viewState(state, "vendor-demo");
  assert.ok(vendor.bookings.length);
  assert.ok(vendor.bookings.every((booking) => booking.vendorId === "vendor-demo"));
  assert.deepEqual(vendor.carts.find((cart) => cart.id === "roast").blockedDates, state.carts[0].blockedDates);
  assert.ok(vendor.users.find((user) => user.id === "customer-demo").mobile);
  assert.ok(!vendor.users.find((user) => user.id === "customer-guest").mobile);
  assert.ok(vendor.notifications.every((notice) => notice.userId === "vendor-demo"));
  assert.deepEqual(vendor.reports, []);
  assert.deepEqual(vendor.audit, []);
});

test("unpublished carts appear only to their owner and administrators", () => {
  const state = example();
  assert.equal(viewState(state, "customer-demo").carts.find((cart) => cart.id === "saj"), undefined);
  assert.ok(viewState(state, "vendor-8").carts.find((cart) => cart.id === "saj").rejectionReason);
  const admin = viewState(state, "admin-demo");
  assert.equal(admin.carts.length, state.carts.length);
  assert.equal(admin.reviews.length, state.reviews.length);
  assert.equal(admin.audit.length, 1);
  assert.equal(admin.reports.length, 1);
});

test("neither administrative nor personal views disclose authentication data", () => {
  const state = example();
  for (const id of [null, "admin-demo", "customer-demo", "vendor-demo"]) {
    const wire = JSON.stringify(viewState(state, id));
    assert.doesNotMatch(wire, /passwordHash|passwordSalt|resetTokens|loginAttempts|test-token/);
  }
  const customer = viewState(state, "customer-guest");
  assert.ok(customer.users.some((user) => user.email === "sara@arabati.demo"));
  assert.ok(customer.bookings.every((booking) => booking.customerId === "customer-guest"));
  assert.equal(customer.reports[0].id, "R-204");
  state.users.find((user) => user.id === "customer-guest").status = "Suspended";
  assert.deepEqual(viewState(state, "customer-guest").reports, []);
});
