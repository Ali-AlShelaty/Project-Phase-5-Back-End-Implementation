import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { validatePayload } from "./validation.js";
import {
  isPublic,
  RuleError,
  requireRule,
  validateAccount,
  validateBooking,
  validateListing,
  validMobile,
  validEmail,
  normalizeEmail,
  unavailable,
  isFuture,
  eventStart,
  eventEnd,
} from "../src/domain/rules.js";

const id = (prefix, state) => `${prefix}-${++state.sequence}`;
const tokenId = () => randomBytes(32).toString("hex");
const tokenHash = (token) => createHash("sha256").update(token).digest("hex");
const deriveKey = promisify(scrypt);
const missingSalt = randomBytes(16).toString("hex");
const missingHash = "0".repeat(128);

export async function checkPassword(user, password) {
  const stored = Buffer.from(user?.passwordHash ?? missingHash, "hex");
  const derived = await deriveKey(password, user?.passwordSalt ?? missingSalt, 64);
  const matches = stored.length === derived.length && timingSafeEqual(stored, derived);
  return !!user?.passwordHash && matches;
}
export async function setPassword(user, password) {
  user.passwordSalt = randomBytes(16).toString("hex");
  user.passwordHash = (await deriveKey(password, user.passwordSalt, 64)).toString("hex");
}

function notify(state, userId, title, body, link = {}) {
  state.notifications.unshift({
    id: id("N", state),
    userId,
    title,
    body,
    ...link,
    read: false,
    createdAt: new Date().toISOString(),
  });
}
function audit(state, actor, action, target, reason, now) {
  state.audit.unshift({
    id: id("AUD", state),
    actorId: actor.id,
    actorName: actor.name,
    action,
    target,
    reason,
    createdAt: now.toISOString(),
  });
}
function moveBooking(state, booking, status, note, now) {
  booking.status = status;
  booking.history.push({ status, note, at: now.toISOString() });
  notify(
    state,
    booking.customerId,
    `Booking ${status.toLowerCase()}`,
    `${booking.cartName} · ${booking.id}${note ? ` · ${note}` : ""}`,
    { bookingId: booking.id },
  );
  notify(
    state,
    booking.vendorId,
    `Booking ${status.toLowerCase()}`,
    `${booking.id} · ${note || status}`,
    { bookingId: booking.id },
  );
}
const fieldsValid = (errors) =>
  requireRule(
    Object.keys(errors).length === 0,
    "Please check the highlighted fields.",
    errors,
  );
function requirePermission(condition, message) {
  if (!condition) throw Object.assign(new RuleError(message), { status: 403 });
}
function actorFor(state, actorId) {
  const actor = state.users.find((u) => u.id === actorId);
  requirePermission(
    actor?.status === "Active",
    "This action is not available for your account.",
  );
  return actor;
}
function ownBooking(state, actor, bookingId) {
  const booking = state.bookings.find((b) => b.id === bookingId);
  requirePermission(
    booking &&
      (actor.role === "admin" ||
        (actor.role === "vendor" && booking.vendorId === actor.id) ||
        (actor.role === "customer" && booking.customerId === actor.id)),
    "This booking is not available for your account.",
  );
  return booking;
}

// Compute one transition on a private copy. The MongoDB store commits its changes atomically.
export async function applyAction(
  input,
  actorId,
  type,
  payload = {},
  now = new Date(),
) {
  payload = validatePayload(type, payload);
  const state = structuredClone(input);
  let result;
  if (type === "register") {
    fieldsValid(validateAccount(payload, state.users));
    const user = {
      id: id("U", state),
      name: payload.name.trim(),
      email: normalizeEmail(payload.email),
      mobile: payload.mobile.replace(/[\s-]/g, ""),
      role: payload.role,
      status: "Active",
      sessionVersion: 0,
    };
    await setPassword(user, payload.password);
    state.users.push(user);
    if (user.role === "vendor")
      state.carts.push({
        id: id("cart", state),
        vendorId: user.id,
        name: "",
        category: "Coffee",
        tagline: "",
        description: "",
        cities: [],
        baseCity: "Al Khobar",
        theme: "terracotta",
        status: "Draft",
        suspended: false,
        blockedDates: [],
        photo: null,
        menu: [],
        packages: [],
      });
    result = user.id;
  } else if (type === "signIn") {
    const email = normalizeEmail(payload.email || "");
    state.loginAttempts = state.loginAttempts.filter(
      (a) => new Date(a.at).getTime() > now.getTime() - 900000,
    );
    const attempts = state.loginAttempts.filter((a) => a.email === email);
    if (attempts.length >= 5) {
      throw Object.assign(
        new RuleError("Too many attempts. Try again in 15 minutes, or reset your password."),
        { status: 429 },
      );
    }
    const user = state.users.find((u) => normalizeEmail(u.email) === email);
    const validPassword = await checkPassword(user, payload.password);
    if (user?.status !== "Active" || !validPassword) {
      state.loginAttempts.push({ email, at: now.toISOString() });
      state.revision++;
      return {
        state,
        result: null,
        authenticationError:
          "The email or password is incorrect, or this account is unavailable.",
      };
    }
    state.loginAttempts = state.loginAttempts.filter((a) => a.email !== email);
    result = user.id;
  } else if (type === "requestReset") {
    requireRule(validEmail(payload.email), "Enter a valid email address.", {
      email: "Enter a valid email address.",
    });
    const user = state.users.find(
      (u) => normalizeEmail(u.email) === normalizeEmail(payload.email),
    );
    const token = tokenId();
    state.resetTokens = state.resetTokens.filter(
      (t) => !t.used && t.expires > now.getTime(),
    );
    if (user) state.resetTokens.push({
      token: tokenHash(token),
      userId: user.id,
      expires: now.getTime() + 1800000,
      used: false,
    });
    result = token;
  } else if (type === "resetPassword") {
    const hash = tokenHash(payload.token);
    const token = state.resetTokens.find(
      (t) => t.token === hash && !t.used && t.expires > now.getTime(),
    );
    requireRule(
      token?.userId,
      "This link is invalid or expired. Please request another reset link.",
    );
    requireRule(
      payload.password?.length >= 12 && payload.password === payload.confirm,
      "Use matching passwords of at least 12 characters.",
      {
        password: "Use at least 12 characters.",
        confirm:
          payload.password !== payload.confirm
            ? "Passwords must match."
            : undefined,
      },
    );
    const user = state.users.find((u) => u.id === token.userId);
    await setPassword(user, payload.password);
    user.sessionVersion = (user.sessionVersion || 0) + 1;
    state.resetTokens
      .filter((t) => t.userId === user.id)
      .forEach((t) => (t.used = true));
    state.loginAttempts = state.loginAttempts.filter((attempt) => attempt.email !== user.email);
    result = user.id;
  } else {
    const actor = actorFor(state, actorId);
    if (type === "saveProfile") {
      const errors = {};
      if (payload.name?.trim().length < 2 || !payload.name?.trim())
        errors.name = "Enter a name with at least 2 characters.";
      if (!validMobile(payload.mobile))
        errors.mobile = "Use a valid Saudi mobile number.";
      fieldsValid(errors);
      actor.name = payload.name.trim();
      actor.mobile = payload.mobile.replace(/[\s-]/g, "");
      result = actor.id;
    } else if (type === "changePassword") {
      requireRule(
        await checkPassword(actor, payload.current),
        "Your current password is incorrect.",
        { current: "The current password is incorrect." },
      );
      requireRule(
        payload.password?.length >= 12 && payload.password === payload.confirm,
        "Use matching new passwords of at least 12 characters.",
        {
          password: "Use at least 12 characters.",
          confirm:
            payload.password !== payload.confirm
              ? "Passwords must match."
              : undefined,
        },
      );
      await setPassword(actor, payload.password);
      actor.sessionVersion = (actor.sessionVersion || 0) + 1;
      state.resetTokens = state.resetTokens.filter((token) => token.userId !== actor.id);
      result = actor.id;
    } else if (type === "requestBooking") {
      requirePermission(actor.role === "customer", "Please sign in as a customer to request a booking.");
      const cart = state.carts.find((c) => c.id === payload.cartId),
        pkg = cart?.packages.find((p) => p.id === payload.packageId);
      requireRule(
        cart && pkg,
        "This package is no longer available. Choose another package.",
      );
      fieldsValid(validateBooking(state, actor, cart, pkg, payload, now));
      const booking = {
        id: id("ARB", state),
        customerId: actor.id,
        vendorId: cart.vendorId,
        cartId: cart.id,
        cartName: cart.name,
        status: "Pending",
        package: { ...pkg },
        date: payload.date,
        time: payload.time,
        city: payload.city,
        venue: payload.venue.trim(),
        guests: Number(payload.guests),
        duration: Number(payload.duration),
        budget: Number(payload.budget),
        notes: payload.notes?.trim() || "",
        createdAt: now.toISOString(),
        history: [
          {
            status: "Pending",
            at: now.toISOString(),
            note: "Booking request submitted.",
          },
        ],
      };
      state.bookings.unshift(booking);
      notify(
        state,
        actor.id,
        "Your request is on its way",
        `${cart.name} · ${booking.id}`,
        { bookingId: booking.id },
      );
      notify(
        state,
        cart.vendorId,
        "A new gathering is waiting",
        `${actor.name} sent booking ${booking.id}.`,
        { bookingId: booking.id },
      );
      result = booking.id;
    } else if (
      ["decideBooking", "cancelBooking", "completeBooking", "review"].includes(
        type,
      )
    ) {
      const booking = ownBooking(state, actor, payload.bookingId);
      if (type === "decideBooking") {
        requirePermission(actor.role === "vendor", "Only the vendor can decide a pending request.");
        requireRule(
          booking.status === "Pending",
          "Only the vendor can decide a pending request.",
        );
        requireRule(
          eventStart(booking) > now.getTime(),
          "This event date has passed. A new decision cannot be made.",
        );
        requireRule(
          ["Accepted", "Declined"].includes(payload.status),
          "Choose accept or decline.",
        );
        if (payload.status === "Accepted") {
          const cart = state.carts.find((c) => c.id === booking.cartId);
          requireRule(
            cart && isPublic(state, cart),
            "This listing must be active and approved to accept new requests.",
          );
          requireRule(
            !unavailable(state, booking.cartId, booking.date, booking.id),
            "Availability changed. This date has already been reserved or blocked.",
          );
          state.bookings
            .filter(
              (b) =>
                b.id !== booking.id &&
                b.cartId === booking.cartId &&
                b.date === booking.date &&
                b.status === "Pending",
            )
            .forEach((b) =>
              moveBooking(
                state,
                b,
                "Declined",
                "The cart was reserved for another event on this date.",
                now,
              ),
            );
        }
        moveBooking(
          state,
          booking,
          payload.status,
          payload.note?.trim() ||
            `Vendor ${payload.status.toLowerCase()} the request.`,
          now,
        );
        result = booking.id;
      } else if (type === "cancelBooking") {
        requirePermission(actor.role === "customer", "Only the customer can cancel this booking.");
        requireRule(
          ["Pending", "Accepted"].includes(booking.status) &&
            eventStart(booking) > now.getTime(),
          "Only your pending or accepted future bookings can be cancelled.",
        );
        requireRule(payload.reason?.trim(), "Enter a cancellation reason.", {
          reason: "Please enter a reason.",
        });
        moveBooking(state, booking, "Cancelled", payload.reason.trim(), now);
        result = booking.id;
      } else if (type === "completeBooking") {
        requirePermission(actor.role === "vendor", "Only the vendor can complete this booking.");
        requireRule(
          booking.status === "Accepted" &&
            eventEnd(booking) <= now.getTime(),
          "Only an accepted event that has ended can be marked completed.",
        );
        moveBooking(
          state,
          booking,
          "Completed",
          "Vendor marked the event complete. A verified review is now available.",
          now,
        );
        result = booking.id;
      } else {
        requirePermission(actor.role === "customer", "Only the customer can review this booking.");
        requireRule(
          booking.status === "Completed",
          "Only your completed events can be reviewed.",
        );
        requireRule(
          !state.reviews.some((r) => r.bookingId === booking.id),
          "You have already reviewed this event.",
        );
        const errors = {};
        if (
          !Number.isInteger(Number(payload.rating)) ||
          payload.rating < 1 ||
          payload.rating > 5
        )
          errors.rating = "Choose 1 to 5 stars.";
        if (
          payload.text?.trim().length < 10 ||
          payload.text?.trim().length > 1000 ||
          !payload.text?.trim()
        )
          errors.text = "Write between 10 and 1,000 characters.";
        fieldsValid(errors);
        const review = {
          id: id("REV", state),
          cartId: booking.cartId,
          bookingId: booking.id,
          customerId: actor.id,
          author: actor.name,
          rating: Number(payload.rating),
          text: payload.text.trim(),
          createdAt: now.toISOString(),
          hidden: false,
        };
        state.reviews.unshift(review);
        notify(
          state,
          actor.id,
          "Your verified review is published",
          "Thank you for sharing your experience.",
          { bookingId: booking.id },
        );
        result = review.id;
      }
    } else if (type === "saveListing") {
      requirePermission(actor.role === "vendor", "Only a vendor can edit a listing.");
      const cart = state.carts.find((c) => c.vendorId === actor.id);
      requireRule(cart, "No listing found.");
      const updated = {
        ...cart,
        ...payload.cart,
        id: cart.id,
        vendorId: actor.id,
        status: cart.status,
        suspended: cart.suspended,
        blockedDates: cart.blockedDates,
      };
      requireRule(
        !updated.photo || /^data:image\/(png|jpeg);base64,/.test(updated.photo),
        "Use a JPG or PNG image.",
      );
      if (payload.submit || cart.status === "Approved")
        fieldsValid(validateListing(updated));
      else
        requireRule(
          updated.name?.trim().length >= 3,
          "Enter a cart name before saving your draft.",
          { name: "Enter at least 3 characters." },
        );
      if (payload.submit && cart.status !== "Approved") {
        updated.status = "Pending";
        updated.rejectionReason = "";
        updated.submittedAt = now.toISOString();
        state.users
          .filter((u) => u.role === "admin" && u.status === "Active")
          .forEach((u) =>
            notify(
              state,
              u.id,
              "New vendor application",
              `${updated.name} is ready for review.`,
              { cartId: cart.id },
            ),
          );
      }
      Object.assign(cart, updated);
      result = cart.id;
    } else if (type === "blockDate") {
      requirePermission(
        actor.role === "vendor",
        "Only a vendor can manage availability.",
      );
      const cart = state.carts.find((c) => c.vendorId === actor.id);
      requireRule(cart, "No listing found.");
      requireRule(isFuture(payload.date, now), "Choose a future date.");
      requireRule(
        !state.bookings.some(
          (b) =>
            b.cartId === cart.id &&
            b.date === payload.date &&
            b.status === "Accepted",
        ),
        "An accepted event reserves this full date and cannot be blocked.",
      );
      if (cart.blockedDates.includes(payload.date))
        cart.blockedDates = cart.blockedDates.filter((d) => d !== payload.date);
      else {
        cart.blockedDates.push(payload.date);
        state.bookings
          .filter(
            (b) =>
              b.cartId === cart.id &&
              b.date === payload.date &&
              b.status === "Pending",
          )
          .forEach((b) =>
            moveBooking(
              state,
              b,
              "Declined",
              "The vendor blocked this date.",
              now,
            ),
          );
      }
      result = payload.date;
    } else if (type === "report") {
      const cart = state.carts.find((c) => c.id === payload.cartId);
      requireRule(cart && isPublic(state, cart), "This listing is unavailable.");
      requireRule(
        payload.targetType === "listing" ||
          (payload.targetType === "review" &&
            state.reviews.some(
              (r) =>
                r.id === payload.targetId && r.cartId === cart.id && !r.hidden,
            )),
        "This report target is unavailable.",
      );
      const targetId =
        payload.targetType === "listing" ? cart.id : payload.targetId;
      requireRule(
        !state.reports.some(
          (r) =>
            r.reporterId === actor.id &&
            r.targetId === targetId &&
            r.targetType === payload.targetType &&
            r.status === "Open",
        ),
        "You already have an open report for this content.",
      );
      const errors = {};
      if (!payload.reason?.trim()) errors.reason = "Choose a reason.";
      if (
        !payload.details?.trim() ||
        payload.details.trim().length < 20 ||
        payload.details.trim().length > 1000
      )
        errors.details = "Write between 20 and 1,000 characters.";
      fieldsValid(errors);
      const targetSnapshot =
        payload.targetType === "review"
          ? state.reviews.find((r) => r.id === targetId)?.text
          : cart.description;
      const report = {
        id: id("R", state),
        cartId: cart.id,
        targetId,
        targetType: payload.targetType,
        targetSnapshot,
        reporterId: actor.id,
        reason: payload.reason,
        details: payload.details.trim(),
        status: "Open",
        createdAt: now.toISOString(),
      };
      state.reports.unshift(report);
      state.users
        .filter((u) => u.role === "admin")
        .forEach((u) =>
          notify(
            state,
            u.id,
            "New content report",
            `${report.id} needs review.`,
            { reportId: report.id },
          ),
        );
      result = report.id;
    } else if (type === "verifyListing") {
      requirePermission(actor.role === "admin", "Administrator access required.");
      const cart = state.carts.find((c) => c.id === payload.cartId);
      requireRule(
        cart?.status === "Pending",
        "Only pending applications can be decided.",
      );
      requireRule(
        ["Approved", "Rejected"].includes(payload.status),
        "Choose approve or reject.",
      );
      requireRule(
        payload.status !== "Rejected" || payload.reason?.trim(),
        "A rejection reason is required.",
        { reason: "Explain what the vendor should change." },
      );
      if (payload.status === "Approved") {
        requireRule(
          payload.checks?.length === 3 && payload.checks.every(Boolean),
          "Complete all three verification checks.",
        );
        fieldsValid(validateListing(cart));
      }
      cart.status = payload.status;
      cart.rejectionReason =
        payload.status === "Rejected" ? payload.reason.trim() : "";
      audit(
        state,
        actor,
        `Listing ${payload.status.toLowerCase()}`,
        cart.id,
        payload.reason?.trim() ||
          "Profile, menu, packages and service cities verified.",
        now,
      );
      notify(
        state,
        cart.vendorId,
        `Your listing was ${payload.status.toLowerCase()}`,
        cart.rejectionReason || "Your cart is now visible in Discover.",
        { cartId: cart.id },
      );
      result = cart.id;
    } else if (type === "moderate") {
      requirePermission(actor.role === "admin", "Administrator access required.");
      requireRule(payload.reason?.trim(), "Enter a moderation reason.", {
        reason: "A reason is required for the audit record.",
      });
      requireRule(
        ["suspend", "restore"].includes(payload.action),
        "Choose suspend or restore.",
      );
      if (payload.targetType === "user") {
        const target = state.users.find((u) => u.id === payload.targetId);
        requireRule(target, "User not found.");
        requireRule(
          target.id !== actor.id,
          "You cannot moderate your own administrator account.",
        );
        requireRule(
          !(
            payload.action === "suspend" &&
            target.role === "admin" &&
            state.users.filter(
              (u) => u.role === "admin" && u.status === "Active",
            ).length <= 1
          ),
          "The last active administrator must remain active.",
        );
        requireRule(
          target.status ===
            (payload.action === "suspend" ? "Active" : "Suspended"),
          "This account status already changed.",
        );
        target.status = payload.action === "suspend" ? "Suspended" : "Active";
        target.sessionVersion = (target.sessionVersion || 0) + 1;
        notify(
          state,
          target.id,
          `Account ${payload.action === "suspend" ? "suspended" : "restored"}`,
          payload.reason,
        );
      } else {
        const cart = state.carts.find((c) => c.id === payload.targetId);
        requireRule(cart, "Listing not found.");
        requireRule(
          cart.suspended === (payload.action === "restore"),
          "This listing status already changed.",
        );
        cart.suspended = payload.action === "suspend";
        notify(
          state,
          cart.vendorId,
          `Listing ${cart.suspended ? "suspended" : "restored"}`,
          payload.reason,
          { cartId: cart.id },
        );
      }
      audit(
        state,
        actor,
        payload.action,
        `${payload.targetType}:${payload.targetId}`,
        payload.reason.trim(),
        now,
      );
      result = payload.targetId;
    } else if (type === "resolveReport") {
      requirePermission(actor.role === "admin", "Administrator access required.");
      const report = state.reports.find((r) => r.id === payload.reportId);
      requireRule(
        report?.status === "Open",
        "This report has already been resolved.",
      );
      requireRule(payload.reason?.trim(), "Enter a resolution reason.", {
        reason: "A reason is required.",
      });
      requireRule(
        ["dismiss", "hide", "suspend"].includes(payload.action),
        "Choose a valid resolution.",
      );
      if (payload.action === "hide") {
        requireRule(
          report.targetType === "review",
          "Only review reports can hide a review.",
        );
        const review = state.reviews.find((r) => r.id === report.targetId);
        requireRule(review, "The review no longer exists.");
        review.hidden = true;
      }
      if (payload.action === "suspend") {
        const cart = state.carts.find((c) => c.id === report.cartId);
        requireRule(cart, "Listing not found.");
        cart.suspended = true;
        notify(
          state,
          cart.vendorId,
          "Your listing was suspended",
          payload.reason,
          { cartId: cart.id },
        );
      }
      report.status = "Resolved";
      report.resolution = {
        action: payload.action,
        reason: payload.reason.trim(),
        actorId: actor.id,
        at: now.toISOString(),
      };
      audit(
        state,
        actor,
        `Report ${payload.action}`,
        report.id,
        payload.reason.trim(),
        now,
      );
      notify(
        state,
        report.reporterId,
        "Your report was reviewed",
        `${report.id} has been resolved. Thank you for helping the community.`,
      );
      result = report.id;
    } else if (type === "readNotifications") {
      state.notifications
        .filter(
          (n) => n.userId === actor.id && (!payload.id || n.id === payload.id),
        )
        .forEach((n) => (n.read = true));
    } else throw new RuleError("Unknown action. Please refresh and try again.");
  }
  state.revision = (state.revision || 0) + 1;
  return { state, result };
}
