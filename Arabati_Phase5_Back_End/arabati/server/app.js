import express from "express";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { endpoints } from "../src/services/endpoints.js";
import { CATEGORIES, CITIES, isFuture, searchCarts, RuleError } from "../src/domain/rules.js";
import { viewState } from "./views.js";
import { SESSION_TTL_MS } from "./store.js";

const sessionCookie = "arabati_sid";
const ipLimits = { signIn: 60, register: 20, requestReset: 15, resetPassword: 30 };
const rateWindow = 15 * 60 * 1000;
const created = new Set(["register", "requestBooking", "review", "report"]);
const fail = (status, message) => Object.assign(new Error(message), { status });

function tokenFrom(req) {
  return req.headers.cookie?.split(";").map(item => item.trim())
    .find(item => item.startsWith(sessionCookie + "="))?.slice(sessionCookie.length + 1);
}
function page(items, query) {
  const cursor = query.cursor ?? "0";
  if (typeof cursor !== "string" || !/^\d+$/.test(cursor)) throw fail(400, "Invalid cursor.");
  const offset = Number(cursor);
  if (!Number.isSafeInteger(offset) || offset < 0) throw fail(400, "Invalid cursor.");
  const end = offset + 20;
  return { items: items.slice(offset, end), nextCursor: end < items.length ? String(end) : null };
}

function discoveryFilters(query) {
  const { city, category, date, budget, query: name } = query;
  if (
    (city && !CITIES.includes(city)) ||
    (category && !CATEGORIES.includes(category)) ||
    (date && (typeof date !== "string" || !isFuture(date))) ||
    (budget && (typeof budget !== "string" || !Number.isFinite(Number(budget)) || Number(budget) < 0)) ||
    (name && (typeof name !== "string" || name.length > 200))
  ) throw fail(400, "Check the cart filters.");
  return { city, category, date, budget, query: name };
}

export function createApp(store, {
  secure = false, origin, deliverReset, dist = resolve("dist"), trustProxy = false,
} = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", trustProxy);
  app.use((req, res, next) => {
    res.set({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin" });
    next();
  });
  const api = express.Router();
  const cookie = { httpOnly: true, secure, sameSite: "lax", path: "/" };
  function response(out) {
    return { state: viewState(out.state, out.userId), userId: out.userId ?? null, demoMode: !!store.seedDemo };
  }
  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const from = req.get("origin");
      const allowed = from === origin || (!secure && from === req.protocol + "://" + req.get("host"));
      if (req.get("sec-fetch-site") === "cross-site" || (from && !allowed)) {
        throw fail(403, "This request must come from Arabati.");
      }
      if (!req.is("application/json")) throw fail(415, "Send an application/json request.");
    }
    next();
  });
  api.get("/health", async (req, res) => {
    try {
      await store.ping();
    } catch {
      return res.status(503).json({ status: "unavailable", database: "unreachable" });
    }
    res.json({ status: "ok", database: "connected" });
  });
  api.get("/state", async (req, res) => res.json(response(await store.read(tokenFrom(req)))));
  api.get(["/carts", "/carts/:id"], async (req, res) => {
    const filters = req.params.id ? null : discoveryFilters(req.query);
    const { state } = await store.read(null);
    const publicView = viewState(state, null);
    if (req.params.id) {
      const cart = publicView.carts.find(item => item.id === req.params.id);
      if (!cart) throw fail(404, "Cart not found.");
      return res.json({ cart, reviews: publicView.reviews.filter(item => item.cartId === cart.id) });
    }
    res.json(page(searchCarts(publicView, filters), req.query));
  });
  const reads = {
    "/me": ["users", "self"],
    "/bookings": ["bookings"], "/bookings/:id": ["bookings"],
    "/notifications": ["notifications"],
    "/vendor/listing": ["carts", "vendor"],
    "/admin/users": ["users", "admin"], "/admin/users/:id": ["users", "admin"],
    "/admin/listings": ["carts", "admin"], "/admin/listings/:id": ["carts", "admin"],
    "/admin/applications": ["carts", "admin"], "/admin/applications/:id": ["carts", "admin"],
    "/admin/reports": ["reports", "admin"], "/admin/reports/:id": ["reports", "admin"],
    "/admin/audit": ["audit", "admin"],
  };
  for (const [path, [collection, role]] of Object.entries(reads)) {
    api.get(path, async (req, res) => {
      const { state, userId } = response(await store.read(tokenFrom(req)));
      const user = state.users.find(item => item.id === userId);
      if (!user) throw fail(401, "Please sign in.");
      if (role === "self") return res.json(user);
      if (role && user.role !== role) throw fail(403, "Access denied.");
      let items = state[collection];
      if (role === "vendor") return res.json(items.find(item => item.vendorId === userId) ?? null);
      if (path.includes("/applications")) items = items.filter(item => item.status === "Pending");
      if (req.params.id) {
        const item = items.find(item => item.id === req.params.id);
        if (!item) throw fail(404, "Record not found.");
        return res.json(item);
      }
      res.json(page(items, req.query));
    });
  }
  for (const [action, [method, path]] of Object.entries(endpoints)) {
    const json = express.json({ limit: action === "saveListing" ? "8mb" : "64kb" });
    api[method.toLowerCase()](path, json, async (req, res) => {
      const token = tokenFrom(req);
      if (Object.hasOwn(ipLimits, action)) {
        await store.throttle(action + ":" + req.ip, ipLimits[action], rateWindow);
      }
      if (action === "signOut") {
        await store.logout(token);
        res.clearCookie(sessionCookie, cookie);
        return res.json(response(await store.read(null)));
      }
      if (action === "requestReset" && !deliverReset) throw fail(503, "Password recovery is unavailable. Contact the administrator.");
      if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) throw fail(400, "Expected a JSON object.");
      const out = await store.mutate(token, action, { ...req.body, ...req.params });
      if (out.authenticationError) throw fail(401, out.authenticationError);
      if (out.token) res.cookie(sessionCookie, out.token, { ...cookie, maxAge: SESSION_TTL_MS });
      if (action === "changePassword" || (action === "resetPassword" && !out.userId)) {
        res.clearCookie(sessionCookie, cookie);
      }
      if (action === "requestReset") {
        if (out.resetEmail) Promise.resolve().then(() => deliverReset(out.resetEmail, out.result))
          .catch(() => console.error("Password recovery delivery failed. Check mail configuration."));
        return res.status(202).json({ ...response(out), result: null });
      }
      res.status(created.has(action) ? 201 : 200).json({ ...response(out), result: out.result ?? null });
    });
  }
  app.use("/api", api);
  app.use("/api", (req, res) => res.status(404).json({ message: "API route not found." }));
  if (existsSync(dist)) app.use(express.static(dist));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error.status || (error instanceof RuleError ? 422 : 500);
    if (status >= 500) console.error("API failure:", error.name, error.code || status);
    if (status === 429) res.set("Retry-After", String(rateWindow / 1000));
    const message = status === 500 ? "The server could not complete this request." :
      error.type === "entity.parse.failed" ? "Invalid JSON." : error.message;
    res.status(status).json({ message, fields: error.fields || {} });
  });
  return app;
}
