import nodemailer from "nodemailer";
import { openStore } from "./store.js";
import { createApp } from "./app.js";

const production = process.env.NODE_ENV === "production";
const port = Number(process.env.PORT || 3001);
const host = process.env.HOST || "127.0.0.1";
const defaultOrigin = process.env.npm_lifecycle_event === "dev"
  ? "http://localhost:5173"
  : "http://localhost:" + port;
const origin = new URL(process.env.APP_ORIGIN || defaultOrigin).origin;
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be between 1 and 65535.");
if (production && !origin.startsWith("https://")) throw new Error("Set APP_ORIGIN to the public HTTPS origin.");
const proxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
if (!Number.isInteger(proxyHops) || proxyHops < 0) throw new Error("TRUST_PROXY_HOPS must be a non-negative integer.");
const seedDemo = process.env.SEED_DEMO === "true";
if (production && seedDemo) throw new Error("Use a clean database in production.");
const admin = process.env.ADMIN_EMAIL ? {
  name: process.env.ADMIN_NAME || "Arabati administrator", email: process.env.ADMIN_EMAIL,
  mobile: process.env.ADMIN_MOBILE, password: process.env.ADMIN_PASSWORD,
} : null;

const store = await openStore({
  uri: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/arabati?replicaSet=rs0&directConnection=true",
  dbName: process.env.MONGODB_DB || undefined, seedDemo, admin,
});
if (production && store.seedDemo) {
  await store.close();
  throw new Error("This database contains demonstration accounts. Select a clean database.");
}
let deliverReset;
const resetLink = token => origin + "/#/reset?token=" + encodeURIComponent(token);
if (process.env.SMTP_URL && process.env.SMTP_FROM) {
  const mailer = nodemailer.createTransport(process.env.SMTP_URL);
  deliverReset = (to, token) => mailer.sendMail({
    from: process.env.SMTP_FROM, to, subject: "Reset your Arabati password",
    text: "Open this single-use link within 30 minutes to set a new password.\n" + resetLink(token),
  });
} else if (!production && store.seedDemo && ["localhost","127.0.0.1","::1"].includes(host)) {
  deliverReset = (_email, token) => console.info("Local demo password reset:", resetLink(token));
}
const server = createApp(store, {
  secure: production, origin, deliverReset, trustProxy: proxyHops || false,
}).listen(port, host, () => {
  console.info("Arabati API listening on http://" + host + ":" + port);
});
const shutdown = () => server.close(async () => { await store.close(); });
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
