import { createHash, randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { MongoClient } from "mongodb";
import { createSeed, DATA_VERSION } from "../src/data/seed.js";
import { DEMO_PASSWORD } from "../src/domain/rules.js";
import { applyAction, setPassword } from "./actions.js";

const COLLECTIONS = [
  "users", "carts", "bookings", "reviews", "reports",
  "notifications", "audit", "resetTokens", "loginAttempts",
];
const transactionOptions = {
  readConcern: { level: "snapshot" },
  writeConcern: { w: "majority" },
  readPreference: "primary",
};
const digest = (value) => createHash("sha256").update(value).digest("hex");
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const anonymousActions = new Set(["register", "signIn", "requestReset", "resetPassword"]);

function emptyState() {
  return {
    version: DATA_VERSION, revision: 0, sequence: 1100,
    ...Object.fromEntries(COLLECTIONS.map((name) => [name, []])),
  };
}

async function ensureCollections(db) {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  for (const name of [...COLLECTIONS, "metadata", "sessions", "rateLimits"]) {
    if (existing.has(name)) continue;
    try {
      await db.createCollection(name);
    } catch (error) {
      if (error.code !== 48) throw error; // Another instance just created it.
    }
  }
  await db.collection("users").createIndex({ email: 1 }, { unique: true });
  await db.collection("carts").createIndex({ vendorId: 1 }, { unique: true });
  await db.collection("reviews").createIndex({ bookingId: 1 }, { unique: true });
  await db.collection("bookings").createIndex({ cartId: 1, date: 1 }, {
    unique: true, partialFilterExpression: { status: "Accepted" },
  });
  for (const name of ["sessions", "resetTokens", "loginAttempts", "rateLimits"]) {
    await db.collection(name).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  }
}

function prepareRecords(state) {
  for (const record of state.loginAttempts) {
    record.id ??= randomUUID();
  }
  for (const record of state.resetTokens) {
    record.id ??= record.token;
  }
}

function documentFor(name, record) {
  const doc = { ...record, _id: record.id };
  if (name === "resetTokens") doc.expiresAt = new Date(record.expires);
  if (name === "loginAttempts") doc.expiresAt = new Date(Date.parse(record.at) + 900000);
  return doc;
}

// Write only changed documents. The metadata revision makes cross-collection
// rules (e.g. accepting a request and declining competitors) serializable.
async function saveChanges(db, session, previous, next) {
  prepareRecords(next);
  for (const name of COLLECTIONS) {
    const before = new Map(previous[name].map((record) => [record.id, record]));
    const writes = [];
    for (const record of next[name]) {
      const original = before.get(record.id);
      before.delete(record.id);
      if (!original) {
        writes.push({ insertOne: { document: documentFor(name, record) } });
      } else if (!isDeepStrictEqual(original, record)) {
        writes.push({ replaceOne: { filter: { _id: record.id }, replacement: documentFor(name, record) } });
      }
    }
    if (before.size) writes.push({ deleteMany: { filter: { _id: { $in: [...before.keys()] } } } });
    if (writes.length) await db.collection(name).bulkWrite(writes, { session });
  }
}

async function loadState(db, session) {
  const { version, sequence, revision } = await db.collection("metadata").findOne({ _id: "state" }, { session });
  const state = { version, sequence, revision };
  for (const name of COLLECTIONS) {
    const filter = ["resetTokens", "loginAttempts"].includes(name) ? { expiresAt: { $gt: new Date() } } : {};
    const cursor = db.collection(name).find(filter, { session, projection: { _id: 0, expiresAt: 0 } });
    if (["audit", "reports", "bookings", "reviews", "notifications"].includes(name)) {
      cursor.sort({ createdAt: -1, _id: -1 });
    }
    state[name] = await cursor.toArray();
  }
  return state;
}

async function identify(db, session, token, state) {
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return null;
  const key = await db.collection("sessions").findOne({
    _id: digest(token), expiresAt: { $gt: new Date() },
  }, { session });
  if (!key) return null;
  return state.users.find((u) => u.id === key.userId && u.status === "Active"
    && (u.sessionVersion || 0) === key.version)?.id ?? null;
}

export async function openStore({ uri, dbName, seedDemo = false, admin = null }) {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  const db = client.db(dbName);
  const meta = db.collection("metadata");
  const transact = (work) => client.withSession((session) =>
    session.withTransaction(() => work(session), transactionOptions));

  try {
    await client.connect();
    await ensureCollections(db);
    await meta.updateOne({ _id: "state" }, { $setOnInsert: { initialized: false, sequence: 1100, revision: 0, version: DATA_VERSION } }, { upsert: true });
    const initialized = await transact(async (session) => {
      const metadata = await meta.findOne({ _id: "state" }, { session });
      if (metadata.initialized) return metadata.seedDemo;
      await meta.updateOne({ _id: "state" }, { $set: { initialized: true, seedDemo } }, { session });
      const blank = emptyState();
      let state = seedDemo ? createSeed() : emptyState();
      if (seedDemo) {
        for (const user of state.users) await setPassword(user, DEMO_PASSWORD);
      }
      if (admin) {
        const registered = await applyAction(state, null, "register", { ...admin, role: "customer", terms: true });
        state = registered.state;
        state.users.find((user) => user.id === registered.result).role = "admin";
      }
      await saveChanges(db, session, blank, state);
      await meta.updateOne({ _id: "state" }, { $set: { sequence: state.sequence, revision: state.revision } }, { session });
      return seedDemo;
    });

    return {
      seedDemo: initialized,
      close: () => client.close(),
      ping: () => db.command({ ping: 1 }),
      async throttle(key, limit, windowMs) {
        // Each bucket has a unique identity, so all server instances count
        // the same window. Expiration only handles cleanup.
        const bucket = Math.floor(Date.now() / windowMs);
        const _id = digest(key) + ":" + windowMs + ":" + bucket;
        const expiresAt = new Date((bucket + 1) * windowMs);
        const counters = db.collection("rateLimits");
        const update = { $inc: { count: 1 }, $setOnInsert: { expiresAt } };
        const options = { returnDocument: "after", includeResultMetadata: false };
        let counter;
        try {
          counter = await counters.findOneAndUpdate({ _id }, update, { ...options, upsert: true });
        } catch (error) {
          if (error.code !== 11000) throw error;
          counter = await counters.findOneAndUpdate({ _id }, update, options);
        }
        if (counter?.count > limit) {
          throw Object.assign(new Error("Too many requests. Please try again later."), { status: 429 });
        }
      },
      read: (token) => transact(async (session) => {
        const state = await loadState(db, session);
        return { state, userId: await identify(db, session, token, state) };
      }),
      mutate: (token, type, payload) => transact(async (session) => {
        // This write serializes decisions against the same availability and
        // account status. withTransaction retries a stale snapshot automatically.
        await meta.updateOne({ _id: "state" }, { $inc: { writeEpoch: 1 } }, { session });
        const before = await loadState(db, session);
        let userId = await identify(db, session, token, before);
        if (!userId && !anonymousActions.has(type)) {
          throw Object.assign(new Error("Please sign in to continue."), { status: 401 });
        }
        const out = await applyAction(before, userId, type, payload);
        await saveChanges(db, session, before, out.state);
        await meta.updateOne({ _id: "state" }, { $set: { sequence: out.state.sequence, revision: out.state.revision } }, { session });
        let newToken;
        if (type === "signIn" && !out.authenticationError) {
          userId = out.result;
          const user = out.state.users.find((u) => u.id === userId);
          newToken = randomBytes(32).toString("hex");
          if (typeof token === "string" && /^[0-9a-f]{64}$/.test(token)) {
            await db.collection("sessions").deleteOne({ _id: digest(token) }, { session });
          }
          await db.collection("sessions").insertOne({
            _id: digest(newToken), userId, version: user.sessionVersion || 0,
            expiresAt: new Date(Date.now() + SESSION_TTL_MS),
          }, { session });
        } else if (type === "changePassword" || (type === "resetPassword" && out.result === userId)) {
          userId = null;
        }
        const resetEmail = type === "requestReset"
          ? out.state.users.find((user) => user.email === payload.email.trim().toLowerCase())?.email ?? null
          : null;
        return { ...out, userId, token: newToken, resetEmail };
      }),
      logout: (token) => transact(async (session) => {
        if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return;
        await meta.updateOne({ _id: "state" }, { $inc: { writeEpoch: 1 } }, { session });
        await db.collection("sessions").deleteOne({ _id: digest(token) }, { session });
      }),
    };
  } catch (error) {
    await client.close();
    throw error;
  }
}
