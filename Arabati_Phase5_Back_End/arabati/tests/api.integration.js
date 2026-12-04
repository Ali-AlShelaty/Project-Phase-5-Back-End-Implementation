import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { MongoClient } from "mongodb";
import { dateAt, DEMO_PASSWORD } from "../src/domain/rules.js";
import { endpoints } from "../src/services/endpoints.js";
import { createApp } from "../server/app.js";
import { openStore } from "../server/store.js";

const uri = process.env.MONGODB_URI ||
  "mongodb://127.0.0.1:27017/arabati?replicaSet=rs0&directConnection=true";
const customerEmail = "customer@arabati.demo";
const password = "TestingArabati123!";
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1sAAAAASUVORK5CYII=";

test("Arabati HTTP workflows with a real MongoDB database", { timeout: 45000 }, async (t) => {
  const dbName = "arabati_test_" + randomUUID().replaceAll("-", "");
  const mail = [];
  const handles = new Set();
  t.after(async () => {
    for (const handle of handles) await handle.close();
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 3000 });
    try {
      await client.db(dbName).dropDatabase();
    } finally {
      await client.close();
    }
  });

  async function start(seedDemo = false) {
    const store = await openStore({ uri, dbName, seedDemo });
    const app = createApp(store, {
      deliverReset: (email, token) => mail.push({ email, token }),
    });
    const server = app.listen(0, "127.0.0.1");
    const handle = {
      async close() {
        await new Promise(resolve => server.close(resolve));
        await store.close();
        handles.delete(handle);
      },
      get url() {
        return "http://127.0.0.1:" + server.address().port + "/api";
      },
    };
    handles.add(handle);
    await once(server, "listening");
    return handle;
  }

  let main = await start(true);
  async function getResponse(path, { body, method = "GET", cookie, headers, host = main } = {}) {
    return fetch(host.url + path, {
      method,
      headers: {
        ...(body !== undefined && { "Content-Type": "application/json" }),
        ...(cookie && { Cookie: cookie }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async function get(path, status = 200, cookie) {
    const response = await getResponse(path, { cookie });
    assert.equal(response.status, status, path + " " + await response.clone().text());
    return response.json();
  }

  async function mutate(type, payload, status, cookie, host) {
    const [method, template] = endpoints[type];
    const body = { ...payload };
    const path = template.replace(/:(\w+)/g, (_, param) => {
      const value = body[param];
      delete body[param];
      return encodeURIComponent(value);
    });
    const response = await getResponse(path, { body, method, cookie, host });
    if (status) assert.equal(response.status, status, type + " " + await response.clone().text());
    const data = await response.json();
    return { response, data };
  }

  async function signIn(email, loginPassword = DEMO_PASSWORD) {
    const { data, response } = await mutate("signIn", { email, password: loginPassword }, 200);
    assert.ok(data.userId);
    const header = response.headers.get("set-cookie");
    assert.match(header, /HttpOnly/i);
    assert.match(header, /SameSite=Lax/i);
    return header.split(";")[0];
  }

  async function register(email, role) {
    const { data } = await mutate("register", {
      name: "Integration " + role, email, mobile: "0501234567",
      password, role, terms: true,
    }, 201);
    return data.result;
  }

  const bookingRequest = {
    cartId: "roast", packageId: "roast-standard", date: dateAt(40), time: "18:00",
    city: "Al Khobar", venue: "Test celebration hall", guests: 40,
    duration: 3, budget: 1500, terms: true,
  };
  let customer, anotherCustomer, vendor, admin, newVendor, firstBooking, secondBooking, winningBooking;

  await t.test("public discovery, request validation, and signed-in permissions", async () => {
    assert.deepEqual(await get("/health"), { status: "ok", database: "connected" });
    const { state, demoMode } = await get("/state");
    assert.equal(demoMode, true);
    assert.equal(state.carts.length, 6);
    assert.equal(state.bookings.length, 0);
    assert.equal(state.reports.length, 0);
    assert.equal(state.users.some(user => user.email || user.mobile), false);
    assert.equal(state.resetTokens, undefined);
    assert.equal((await get("/carts?city=Al%20Khobar&category=Coffee")).items.length, 2);
    await get("/carts?query=tea&query=coffee", 400);
    await get("/carts/palm", 404);
    await get("/bookings", 401);
    await mutate("requestBooking", bookingRequest, 401);
    const badOrigin = await getResponse("/auth/login", {
      method: "POST", body: { email: customerEmail, password },
      headers: { Origin: "https://unrelated.example" },
    });
    assert.equal(badOrigin.status, 403);

    customer = await signIn(customerEmail);
    vendor = await signIn("vendor@arabati.demo");
    admin = await signIn("admin@arabati.demo");
    const me = await get("/me", 200, customer);
    assert.equal(me.email, customerEmail);
    assert.equal(me.passwordHash, undefined);
    const adminRecords = await get("/admin/users", 200, admin);
    assert.ok(adminRecords.items.length > 0);
    assert.equal(adminRecords.items.some(user => user.passwordHash || user.passwordSalt), false);
    await get("/admin/users", 403, customer);
    await mutate("requestBooking", bookingRequest, 403, vendor);
    await mutate("requestBooking", { ...bookingRequest, venue: 2 }, 422, customer);
    const anotherEmail = "peer@example.test";
    await register(anotherEmail, "customer");
    anotherCustomer = await signIn(anotherEmail, password);
  });

  await t.test("booking ownership and competing approvals across two server instances", async () => {
    firstBooking = (await mutate("requestBooking", bookingRequest, 201, customer)).data.result;
    secondBooking = (await mutate("requestBooking", bookingRequest, 201, anotherCustomer)).data.result;
    await mutate("requestBooking", bookingRequest, 422, customer);
    await get("/bookings/" + secondBooking, 404, customer);
    await mutate("cancelBooking", {
      bookingId: secondBooking, reason: "A change of plans",
    }, 403, customer);
    await mutate("decideBooking", { bookingId: firstBooking, status: "Accepted" }, 403, admin);
    const secondServer = await start();
    try {
      const results = await Promise.all([
        mutate("decideBooking", { bookingId: firstBooking, status: "Accepted" }, null, vendor, main),
        mutate("decideBooking", { bookingId: secondBooking, status: "Accepted" }, null, vendor, secondServer),
      ]);
      assert.deepEqual(results.map(entry => entry.response.status).sort(), [200, 422]);
      winningBooking = results.find(entry => entry.response.ok).data.result;
    } finally {
      await secondServer.close();
    }
    const vendorBookings = (await get("/bookings", 200, vendor)).items;
    assert.equal(vendorBookings.filter(booking =>
      booking.date === bookingRequest.date && booking.status === "Accepted",
    ).length, 1);
    const losingBooking = vendorBookings.find(booking =>
      [firstBooking, secondBooking].includes(booking.id) && booking.id !== winningBooking,
    );
    assert.equal(losingBooking.status, "Declined");
    assert.ok((await get("/carts/roast")).cart.blockedDates.includes(bookingRequest.date));
    const winner = winningBooking === firstBooking ? customer : anotherCustomer;
    assert.ok((await get("/state", 200, winner)).state.users.find(u => u.id === "vendor-demo").mobile);
    const notifications = (await get("/notifications", 200, vendor)).items;
    assert.ok(notifications.some(notice => notice.bookingId === winningBooking));
    const { data } = await mutate("readNotifications", { id: notifications[0].id }, 200, vendor);
    assert.equal(data.state.notifications.find(notice => notice.id === notifications[0].id).read, true);
  });

  await t.test("persisted booking survives reopening and cancellation releases the date", async () => {
    await main.close();
    main = await start();
    const winner = winningBooking === firstBooking ? customer : anotherCustomer;
    const saved = await get("/bookings/" + winningBooking, 200, winner);
    assert.equal(saved.status, "Accepted");
    assert.equal(saved.package.price, 1200);
    assert.equal(saved.history.length, 2);
    await mutate("cancelBooking", {
      bookingId: winningBooking, reason: "The event was rescheduled.",
    }, 200, winner);
    assert.equal((await get("/carts/roast")).cart.blockedDates.includes(bookingRequest.date), false);
    await mutate("blockDate", { date: bookingRequest.date }, 200, vendor);
    assert.ok((await get("/carts/roast")).cart.blockedDates.includes(bookingRequest.date));
    await mutate("blockDate", { date: bookingRequest.date }, 200, vendor);
  });

  await t.test("vendor listing submission, photo storage, and administrator approval", async () => {
    const email = "new-vendor@example.test";
    const userId = await register(email, "vendor");
    newVendor = await signIn(email, password);
    const listing = await get("/vendor/listing", 200, newVendor);
    assert.equal(listing.vendorId, userId);
    assert.equal(listing.status, "Draft");
    const cart = {
      name: "Test Coffee Cart", category: "Coffee", tagline: "Coffee for your event",
      description: "Fresh coffee prepared for private gatherings in Al Khobar.",
      baseCity: "Al Khobar", cities: ["Al Khobar"], photo: png,
      menu: [{ id: "m-1", name: "Espresso", price: 12 }],
      packages: [{ id: "p-1", name: "Small gathering", price: 500, capacity: 40, duration: 2 }],
    };
    await mutate("saveListing", { cart, submit: true }, 200, newVendor);
    await get("/carts/" + listing.id, 404);
    await mutate("verifyListing", {
      cartId: listing.id, status: "Approved", checks: [true, true, true],
    }, 403, customer);
    await mutate("verifyListing", {
      cartId: listing.id, status: "Approved", checks: [true, true, true],
    }, 200, admin);
    const published = await get("/carts/" + listing.id);
    assert.equal(published.cart.name, cart.name);
    assert.equal(published.cart.photo, png);
    assert.equal(published.cart.rejectionReason, undefined);
    await mutate("moderate", {
      targetType: "user", targetId: userId, action: "suspend", reason: "Pending follow-up.",
    }, 200, admin);
    await get("/me", 401, newVendor);
    await get("/carts/" + listing.id, 404);
  });

  await t.test("completed booking, verified review, report resolution, and audit", async () => {
    const bookingId = "ARB-1020";
    await mutate("completeBooking", { bookingId }, 200, vendor);
    const review = await mutate("review", {
      bookingId, rating: 5, text: "The cart arrived on time and served great coffee.",
    }, 201, customer);
    const reviewId = review.data.result;
    const reviewAgain = await mutate("review", {
      bookingId, rating: 5, text: "This second review should be rejected.",
    }, 422, customer);
    assert.match(reviewAgain.data.message, /already reviewed/);
    assert.ok((await get("/carts/roast")).reviews.some(entry => entry.id === reviewId));
    const report = await mutate("report", {
      cartId: "roast", targetType: "review", targetId: reviewId, reason: "Other",
      details: "The moderator should review this entry for the class demonstration.",
    }, 201, anotherCustomer);
    const reportId = report.data.result;
    assert.equal((await get("/state", 200, vendor)).state.reports.length, 0);
    await mutate("resolveReport", {
      reportId, action: "hide", reason: "Reviewed and resolved in the demonstration.",
    }, 200, admin);
    assert.equal((await get("/admin/reports/" + reportId, 200, admin)).status, "Resolved");
    assert.equal((await get("/carts/roast")).reviews.some(entry => entry.id === reviewId), false);
    const audit = (await get("/admin/audit", 200, admin)).items;
    assert.ok(audit.some(entry => entry.target === reportId && entry.actorId === "admin-demo"));
  });

  await t.test("one-use password recovery, session invalidation, and logout", async () => {
    const requested = await mutate("requestReset", { email: customerEmail }, 202);
    assert.equal(requested.data.result, null);
    assert.equal(requested.data.state.resetTokens, undefined);
    assert.equal(mail.length, 1);
    assert.equal(mail[0].email, customerEmail);
    assert.ok(!JSON.stringify(requested.data).includes(mail[0].token));
    const unknown = await mutate("requestReset", { email: "unknown@example.test" }, 202);
    assert.equal(unknown.data.result, null);
    assert.equal(mail.length, 1);
    const reset = { token: mail[0].token, password, confirm: password };
    await mutate("resetPassword", reset, 200);
    await mutate("resetPassword", reset, 422);
    await get("/me", 401, customer);
    await mutate("signIn", { email: customerEmail, password: DEMO_PASSWORD }, 401);
    customer = await signIn(customerEmail, password);
    await mutate("saveProfile", { name: "Updated Customer", mobile: "0501231234" }, 200, customer);
    assert.equal((await get("/me", 200, customer)).name, "Updated Customer");
    await mutate("signOut", {}, 200, customer);
    await get("/me", 401, customer);
  });
});
